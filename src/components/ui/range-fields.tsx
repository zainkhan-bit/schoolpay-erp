"use client";

import { useState } from "react";
import { RANGE_PRESETS } from "@/lib/date-range";
import { Input, Label, Select } from "./form";

/**
 * Date range dropdown for a filter bar. Choosing "Custom range" opens From and To boxes without applying anything yet,
 * filled with the dates that were showing.
 */
export function RangeFields({ value, from, to, today, invalid = false, label = "Date range" }: {
  value: string; from: string | null; to: string | null; today: string; invalid?: boolean; label?: string;
}) {
  const [key, setKey] = useState(value);
  // follow the applied range when it changes (a removed chip, the back button)
  const [applied, setApplied] = useState(value);
  if (applied !== value) { setApplied(value); setKey(value); }
  return (
    <>
      <div>
        <Label htmlFor="range">{label}</Label>
        <Select id="range" name="range" value={key} onChange={(e) => setKey(e.target.value)} data-hold="custom" className="w-[150px]">
          {RANGE_PRESETS.map(([k, text]) => <option key={k} value={k}>{text}</option>)}
        </Select>
      </div>
      {key === "custom" && (
        <>
          <div>
            <Label htmlFor="from">From</Label>
            <Input id="from" name="from" type="date" required min="1900-01-01" max="2199-12-31" defaultValue={from ?? today} aria-invalid={invalid || undefined} className="w-[150px]" />
          </div>
          <div>
            <Label htmlFor="to">To</Label>
            <Input id="to" name="to" type="date" required min="1900-01-01" max="2199-12-31" defaultValue={to ?? today} aria-invalid={invalid || undefined} className="w-[150px]" />
          </div>
        </>
      )}
    </>
  );
}
