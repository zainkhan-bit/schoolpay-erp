import { expect, it } from "vitest";
import { describeReportDelivery } from "../scheduled-report-core";

it("distinguishes demo and partial failure from sent", () => {
  expect(describeReportDelivery(["demo"])).toBe("Demo");
  expect(describeReportDelivery(["sent", "failed"])).toBe("Partial failure");
  expect(describeReportDelivery(["queued", "failed"])).toBe("Queued");
  expect(describeReportDelivery(["sent"])).toBe("Sent");
  expect(describeReportDelivery([])).toBe("No eligible recipients");
});
