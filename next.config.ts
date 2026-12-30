import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Only for the Docker build: it relies on symlinks, which can need extra rights on Windows.
  output: process.env.BUILD_STANDALONE ? "standalone" : undefined,
  // Stops Next.js from looking for lockfiles in parent folders.
  turbopack: { root: import.meta.dirname },
};

export default nextConfig;
