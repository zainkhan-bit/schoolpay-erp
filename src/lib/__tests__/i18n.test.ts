import { expect, it } from "vitest";
import { translate, workspaceDirection } from "../i18n";

it("uses Urdu labels with English fallback and respects explicit school direction", () => {
  expect(translate("ur", "Attendance")).toBe("حاضری");
  expect(translate("ur", "Untranslated label")).toBe("Untranslated label");
  expect(translate("en", "Attendance")).toBe("Attendance");
  expect(workspaceDirection("ur", "auto")).toBe("rtl");
  expect(workspaceDirection("ur", "ltr")).toBe("ltr");
  expect(workspaceDirection("en", "rtl")).toBe("rtl");
});
