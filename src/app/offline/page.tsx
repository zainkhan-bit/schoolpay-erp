import type { Metadata } from "next";
import { StatePage } from "@/components/shell/state-page";
import { RetryButton } from "./retry";

export const metadata: Metadata = { title: "Offline · School Pay" };

export default function Offline() {
  return (
    <StatePage eyebrow="Connection" title="You are offline" body="Reconnect to the internet before doing anything that needs live data.">
      <ul className="space-y-2 text-[12px] text-muted"><li>• Connection unavailable</li><li>• Don’t assume changes were saved</li></ul>
      <div className="mt-6"><RetryButton /></div>
    </StatePage>
  );
}
