/** A same-site path to send the user back to; anything else (other sites, "//host", "/\\host") becomes `fallback`. */
export function safePath(value: unknown, fallback: string) {
  const v = typeof value === "string" ? value : "";
  return /^\/(?![/\\])[^\s]*$/.test(v) ? v : fallback;
}
