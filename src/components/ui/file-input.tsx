"use client";

import type { ComponentProps } from "react";
import { Input } from "./form";

const mb = (n: number) => `${Math.round((n / 1024 / 1024) * 10) / 10} MB`;
/** Says what is wrong with the chosen files before anything is sent. The server checks again. */
export function FileInput({ maxEach, maxTogether, maxFiles = 1, ...props }: Omit<ComponentProps<typeof Input>, "type" | "onChange"> & { maxEach: number; maxTogether?: number; maxFiles?: number }) {
  return <Input {...props} type="file" multiple={maxFiles > 1} onChange={(e) => {
    const files = [...(e.currentTarget.files ?? [])], big = files.find((f) => f.size > maxEach);
    e.currentTarget.setCustomValidity(files.length > maxFiles ? `Choose up to ${maxFiles} files.` : big ? `${big.name} is larger than ${mb(maxEach)}.`
      : maxTogether && files.reduce((n, f) => n + f.size, 0) > maxTogether ? `Together the files may be up to ${mb(maxTogether)}. Send fewer or smaller files.` : "");
    e.currentTarget.reportValidity();
  }} />;
}
