import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Playwright uses 127.0.0.1 for the local dev server. Next blocks
  // cross-origin dev assets unless that host is explicitly trusted.
  allowedDevOrigins: ["127.0.0.1"],
  turbopack: {
    root: path.join(__dirname),
  },
};

export default nextConfig;
