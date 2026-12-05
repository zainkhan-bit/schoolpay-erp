import { describe, expect, it, vi } from "vitest";
import { scoreCommand } from "@/components/shell/command-palette";
import { messageFor } from "@/components/ui/field-check";
import { debounce } from "@/components/ui/filter-form";
import { parseIds } from "@/lib/ids";

describe("command palette ranking", () => {
  const cmd = (label: string, group = "Main") => ({ label, group });
  it("matches every word, in any order", () => {
    expect(scoreCommand(cmd("Fee structure", "Finance"), "structure fee")).toBeGreaterThan(0);
    expect(scoreCommand(cmd("Fee structure"), "fee payroll")).toBe(0);
  });
  it("ranks a label that starts with the query above one that only contains it", () => {
    expect(scoreCommand(cmd("Students"), "stu")).toBeGreaterThan(scoreCommand(cmd("Add students"), "stu"));
  });
  it("also matches the group heading", () => {
    expect(scoreCommand(cmd("Overview", "Finance"), "finance")).toBeGreaterThan(0);
  });
  it("shows everything for an empty query", () => {
    expect(scoreCommand(cmd("Anything"), "  ")).toBe(1);
  });
});

describe("smart field messages", () => {
  const validity = (o: Partial<ValidityState>) => ({ valid: false, valueMissing: false, typeMismatch: false, patternMismatch: false, tooShort: false, tooLong: false, ...o }) as ValidityState;
  const el = (o: Partial<{ validity: ValidityState; title: string; tagName: string; type: string; minLength: number; maxLength: number }>) =>
    ({ validity: validity({}), validationMessage: "browser says no", title: "", tagName: "INPUT", type: "text", ...o });
  it("is empty for a valid field", () => {
    expect(messageFor(el({ validity: { valid: true } as ValidityState }), "Name")).toBe("");
  });
  it("asks to enter or choose a missing value", () => {
    expect(messageFor(el({ validity: validity({ valueMissing: true }) }), "Guardian name")).toBe("Enter guardian name.");
    expect(messageFor(el({ validity: validity({ valueMissing: true }), tagName: "SELECT" }), "Class & section")).toBe("Choose class & section.");
  });
  it("uses the field's title for a pattern mismatch", () => {
    expect(messageFor(el({ validity: validity({ patternMismatch: true }), title: "Use the format 35202-1234567-1." }), "CNIC")).toBe("Use the format 35202-1234567-1.");
  });
  it("explains bad emails and short values", () => {
    expect(messageFor(el({ validity: validity({ typeMismatch: true }), type: "email" }), "Email")).toMatch(/valid email/);
    expect(messageFor(el({ validity: validity({ tooShort: true }), minLength: 3 }), "Name")).toBe("Use at least 3 characters.");
  });
});

describe("debounce", () => {
  it("runs once, after calls stop", () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const d = debounce(fn, 400);
    d(1); d(2); d(3);
    vi.advanceTimersByTime(399);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(3);
    d(4); d.cancel();
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe("bulk selection ids", () => {
  it("keeps positive integers, once each, from repeated or comma-joined values", () => {
    expect(parseIds(["3", "1,2", "2", "x", "-4", "1.5", " 7 "])).toEqual([3, 1, 2, 7]);
  });
  it("caps a selection at 500", () => {
    expect(parseIds([Array.from({ length: 600 }, (_, i) => i + 1).join(",")])).toHaveLength(500);
  });
});
