/** Pure subscription rules (no database), shared by the session guard, the daily job and unit tests. */

export type SubscriptionState = "trial" | "active" | "past_due" | "grace" | "expired" | "suspended" | "none";

export type SubscriptionInput = {
  status: string | null; // subscriptions.status
  renewsOn: string | null; // YYYY-MM-DD: end of the paid (or trial) period
  graceDays: number; // plan grace period after renewsOn
  schoolStatus?: string | null; // schools.status
  today: string; // YYYY-MM-DD
};

export type Effective = {
  state: SubscriptionState;
  /** Data can be read and exported but not changed. Nothing is ever deleted. */
  readOnly: boolean;
  /** Days until the period (or grace) ends; negative once past. */
  daysLeft: number | null;
  graceEndsOn: string | null;
};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 864e5);

export function effectiveSubscription(i: SubscriptionInput): Effective {
  if (i.schoolStatus === "suspended") return { state: "suspended", readOnly: true, daysLeft: null, graceEndsOn: null };
  if (!i.status || !i.renewsOn) return { state: "none", readOnly: false, daysLeft: null, graceEndsOn: null };
  const graceEndsOn = addDays(i.renewsOn, Math.max(0, i.graceDays));
  if (i.status === "expired") return { state: "expired", readOnly: true, daysLeft: diffDays(graceEndsOn, i.today), graceEndsOn };
  const inPeriod = i.today <= i.renewsOn;
  const inGrace = !inPeriod && i.today <= graceEndsOn;
  if (inPeriod) {
    const state: SubscriptionState = i.status === "trial" ? "trial" : i.status === "past_due" ? "past_due" : "active";
    return { state, readOnly: false, daysLeft: diffDays(i.renewsOn, i.today), graceEndsOn };
  }
  if (inGrace) return { state: "grace", readOnly: false, daysLeft: diffDays(graceEndsOn, i.today), graceEndsOn };
  return { state: "expired", readOnly: true, daysLeft: diffDays(graceEndsOn, i.today), graceEndsOn };
}

/** Price of one billing period. Yearly uses the plan's yearly price, or ten months when none is set. */
export function periodPrice(plan: { price_monthly: number; price_yearly: number | null }, cycle: "monthly" | "yearly") {
  if (cycle === "monthly") return Math.round(plan.price_monthly * 100) / 100;
  return Math.round((plan.price_yearly ?? plan.price_monthly * 10) * 100) / 100;
}

export type LimitKind = "students" | "staff" | "campuses";

/** Whether adding `adding` more of something stays within the plan. A null limit means unlimited. */
export function withinLimit(used: number, max: number | null | undefined, adding = 1) {
  return max == null || used + adding <= max;
}

/** Plan change check: every current usage must fit the new plan's limits. Returns the first limit that doesn't fit. */
export function downgradeBlocker(usage: Record<LimitKind, number>, plan: { max_students: number; max_staff: number | null; max_campuses: number }): LimitKind | null {
  if (usage.students > plan.max_students) return "students";
  if (plan.max_staff != null && usage.staff > plan.max_staff) return "staff";
  if (usage.campuses > plan.max_campuses) return "campuses";
  return null;
}
