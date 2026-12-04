"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export function RetryButton() {
  const router = useRouter();
  return (
    <div className="flex flex-wrap gap-3">
      <Button onClick={() => (navigator.onLine ? router.back() : window.location.reload())}>Retry connection</Button>
      <Button variant="secondary" onClick={() => router.push("/login")}>Back to workspace</Button>
    </div>
  );
}
