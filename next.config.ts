import type { NextConfig } from "next";

/** Hosted payment pages the family's browser may post to. PAYMENTS_SIMULATOR_ORIGIN is read at build time and only accepts this machine. */
const PAYMENT_PAGES = ["https://sandbox.jazzcash.com.pk", "https://payments.jazzcash.com.pk", "https://onlinepayments.jazzcash.com.pk"];
const simulator = process.env.PAYMENTS_SIMULATOR_ORIGIN;
if (simulator && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(simulator)) PAYMENT_PAGES.push(simulator);

const nextConfig: NextConfig = {
  // Every ERP page is per-user and reads live data, so pages render on request.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  serverExternalPackages: ["postgres"],
  // Self-contained server bundle; `npm run start:cluster` runs one copy per CPU core behind a shared port.
  output: "standalone",
  poweredByHeader: false,
  // Browser security headers on every response.
  async headers() {
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-src 'self' https://www.openstreetmap.org",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      `form-action 'self' ${PAYMENT_PAGES.join(" ")}`,
      "upgrade-insecure-requests",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
  // Online admission and support forms accept up to 3 documents of 2 MB each, 4 MB together.
  experimental: { serverActions: { bodySizeLimit: "5mb" } },
};

export default nextConfig;
