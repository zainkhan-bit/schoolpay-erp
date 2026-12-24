import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({ sql: () => [] }));
import { emailHeadline } from "../delivery";

it("keeps amounts, marks and names out of alert emails", () => {
  for (const c of ["fees", "results", "attendance", "messages", "leave", "library", "staff", "something-new"]) expect(emailHeadline(c, "Ayesha owes Rs 9,000")).not.toMatch(/Ayesha|9,000/);
  expect(emailHeadline("announcements", "Notice: School closed on Friday")).toBe("School closed on Friday");
});
