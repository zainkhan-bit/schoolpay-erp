import type { NextConfig } from "next";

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
  // Online admission and support forms accept up to 3 documents of 2 MB each.
  experimental: { serverActions: { bodySizeLimit: "7mb" } },
};

export default nextConfig;
