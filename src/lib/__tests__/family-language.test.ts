import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { FAMILY_UR, familyText } from "../family-language";
import { translate } from "../i18n";

const PAGES = [
  ...["page", "child/page", "child/password/page", "attendance/page", "results/page", "transport/page"].map((p) => `src/app/(app)/parent/${p}.tsx`),
  ...["family-page", "family-results", "family-fees", "builder", "route-map", "payment-methods", "online-checkout"].map((c) => `src/components/features/${c}.tsx`),
];
const known = (text: string) => Object.hasOwn(FAMILY_UR, text) || translate("ur", text) !== text;

it("has Urdu for every text the family pages use, with the same values in it", () => {
  const used = PAGES.flatMap((p) => [...readFileSync(p, "utf8").matchAll(/\bt\("([^"]+)"/g)].map((m) => m[1]));
  expect(used.length).toBeGreaterThan(200);
  expect(used.filter((text) => !known(text))).toEqual([]);
  const values = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
  for (const [en, ur] of Object.entries(FAMILY_UR)) expect(values(ur), en).toEqual(values(en));
});

it("writes dates, ages and states in the chosen language", () => {
  const ur = familyText("ur"), en = familyText("en");
  expect(ur.date("2026-12-23T12:00:00Z")).toContain("دسمبر");
  expect(en.date("2026-12-23T12:00:00Z")).toBe("23 Dec 2026");
  expect(ur.ago(new Date(Date.now() - 5 * 60_000).toISOString())).toBe("5 منٹ پہلے");
  expect(en.ago(new Date(Date.now() - 5 * 60_000).toISOString())).toBe("5 min ago");
  expect(ur.state("in_progress")).toBe("In progress");
  expect(ur.state("overdue")).toBe("تاریخ گزر چکی");
  expect(en.t("{n} days", { n: 3 })).toBe("3 days");
});
