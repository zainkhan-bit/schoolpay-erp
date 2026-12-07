/** Shared by the public demo form, its server action and the Super Admin queue. */
export const DEMO_SLOTS = ["Morning (9 am – 12 pm)", "Afternoon (12 – 3 pm)", "Evening (3 – 6 pm)"] as const;

export const REQUEST_STATUS = { new: "New", scheduled: "Scheduled", done: "Done", closed: "Closed" } as const;
export type RequestStatus = keyof typeof REQUEST_STATUS;

/** "Tue, 9 Dec 2026 · Morning (9 am – 12 pm)", or whatever part the visitor gave. */
export function preferredTime(date: string | null, slot: string) {
  const d = date ? new Date(`${date}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "";
  return [d, slot].filter(Boolean).join(" · ");
}
