"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/form";
import { scanQr } from "@/lib/actions/staff-attendance";

type Loc = { state: "idle" | "asking" | "ok" | "denied"; lat?: number; lng?: number };

/** Confirms a scan. When the campus has a geofence, the browser's location is attached first. */
export function ScanForm({ code, needsLocation }: { code: string; needsLocation: boolean }) {
  const [loc, setLoc] = useState<Loc>({ state: "idle" });
  const ask = () => {
    if (!("geolocation" in navigator)) return setLoc({ state: "denied" });
    setLoc({ state: "asking" });
    navigator.geolocation.getCurrentPosition(
      (p) => setLoc({ state: "ok", lat: p.coords.latitude, lng: p.coords.longitude }),
      () => setLoc({ state: "denied" }),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };
  return (
    <form action={scanQr} className="mt-4 space-y-4">
      <div><Label htmlFor="code">Session code</Label><Input id="code" name="code" required defaultValue={code} placeholder="Code under the QR" autoComplete="off" /></div>
      <input type="hidden" name="lat" value={loc.lat ?? ""} />
      <input type="hidden" name="lng" value={loc.lng ?? ""} />
      <ul className="space-y-1 text-[12px]">
        <li className="flex justify-between"><span className="text-muted">Code validation</span><span className="font-bold">{code ? "Code received" : "Awaiting scan"}</span></li>
        <li className="flex justify-between"><span className="text-muted">Location permission</span><span className="font-bold">{needsLocation ? ({ idle: "Required", asking: "Asking…", ok: "Location found", denied: "Not available" }[loc.state]) : "Not required here"}</span></li>
      </ul>
      <div className="flex flex-wrap gap-2">
        {needsLocation && loc.state !== "ok" && <Button type="button" variant="secondary" onClick={ask}>Share my location</Button>}
        <Button type="submit" disabled={needsLocation && loc.state !== "ok"}>Confirm attendance</Button>
      </div>
    </form>
  );
}
