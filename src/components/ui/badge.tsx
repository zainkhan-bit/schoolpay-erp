import type { ReactNode } from "react";

export type Tone = "mint" | "blue" | "amber" | "coral" | "gray" | "brand";

const tones: Record<Tone, string> = {
  mint: "bg-mint text-brand",
  blue: "bg-blue-soft text-[#1d4f91]",
  amber: "bg-amber-soft text-[#8a5a12]",
  coral: "bg-coral-soft text-[#a23b22]",
  gray: "bg-canvas text-muted border border-line",
  brand: "bg-brand text-paper",
};

/** Pill label (Figma: 24px tall, 10px bold). */
export function Badge({ tone = "mint", children, className = "" }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex h-6 shrink-0 items-center rounded-full px-[10px] text-[10px] font-bold whitespace-nowrap ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

const statusTones: Record<string, Tone> = {
  active: "mint", paid: "mint", present: "mint", completed: "mint", approved: "mint", verified: "mint", issued: "mint", published: "mint",
  online: "mint", connected: "mint", healthy: "mint", resolved: "mint", graded: "mint", boarded: "mint", ready: "mint", in_progress: "blue",
  submitted: "blue", under_review: "blue", scheduled: "blue", marking: "blue", trial: "blue", new: "blue", draft: "gray", open: "amber",
  pending: "amber", partial: "amber", late: "amber", leave: "blue", on_leave: "blue", needs_info: "amber", changes_requested: "amber",
  degraded: "amber", maintenance: "amber", unpaid: "amber", returned: "blue", medium: "amber", warning: "amber", past_due: "coral",
  overdue: "coral", absent: "coral", failed: "coral", rejected: "coral", suspended: "coral", offline: "coral", error: "coral",
  failing: "coral", high: "coral", critical: "coral", refunded: "gray", reversed: "gray", void: "gray", cancelled: "gray",
  done: "mint", closed: "gray",
  inactive: "gray", not_connected: "gray", low: "gray", info: "gray", ignored: "gray", revoked: "coral", expired: "coral",
};

/** Status pill with a tone picked from the status value. */
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const text = label ?? status.replace(/_/g, " ");
  return <Badge tone={statusTones[status] ?? "gray"}>{text.charAt(0).toUpperCase() + text.slice(1)}</Badge>;
}
