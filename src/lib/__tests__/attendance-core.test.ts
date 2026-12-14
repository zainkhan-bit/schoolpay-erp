import { expect, it } from "vitest";
import { markUnmarkedPresent } from "../attendance-core";

it("fills only unmarked students and preserves exceptions", () => {
  expect(markUnmarkedPresent({ 1: "", 2: "absent", 3: "late", 4: "leave" }))
    .toEqual({ 1: "present", 2: "absent", 3: "late", 4: "leave" });
});
