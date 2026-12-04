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
};

export default nextConfig;
