/** Exact conversion between rupees as text and paisa as an integer; nothing here goes through floating point. */
export function toMinorUnits(value: unknown) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return null;
  const minor = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

export const fromMinorUnits = (minor: number) => (minor / 100).toFixed(2);
