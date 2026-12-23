/**
 * What a page may load. A script runs only from the app's own files or with this answer's nonce, so markup that slips into a page
 * can't run anything. Styles stay open to inline ones, because charts and progress bars set their sizes that way.
 */
export function contentPolicy(nonce: string, paymentPages = process.env.PAYMENT_PAGES ?? "") {
  return [
    "default-src 'self'",
    // React needs eval for its error messages in development only.
    `script-src 'self' 'nonce-${nonce}'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src 'self' https://www.openstreetmap.org",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action 'self' ${paymentPages}`.trim(),
    "upgrade-insecure-requests",
  ].join("; ");
}
