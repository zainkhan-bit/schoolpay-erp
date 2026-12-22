import { SOURCE_LABEL, type PassPolicy } from "@/lib/passing";
import { marksNeeded } from "@/lib/promotion-core";

/** The passing threshold of an exam in one sentence, the same wherever it is shown. With `max`, also what it means in marks. */
export function Threshold({ policy, max }: { policy: PassPolicy; max?: number }) {
  if (policy.missing === "original") return <><b>Original threshold unavailable.</b> No passing percentage was recorded when this exam was published.</>;
  if (policy.percent === null) return <><b>Setup needed.</b> Passing threshold not set.</>;
  return <>Passing threshold: <b className="text-ink">{policy.percent}%</b>{max ? ` (${marksNeeded(policy.percent, max)} of ${max} marks)` : ""}, {SOURCE_LABEL[policy.source!]}.</>;
}
