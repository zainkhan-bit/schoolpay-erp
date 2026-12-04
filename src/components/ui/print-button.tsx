"use client";

import { Button } from "./button";

export function PrintButton({ children = "Print" }: { children?: React.ReactNode }) {
  return (
    <Button type="button" onClick={() => window.print()}>
      {children}
    </Button>
  );
}
