import path from "node:path";
import type { NextConfig } from "next";

// Monorepo root (apps/web -> ../..): lets Turbopack and file tracing reach hoisted
// node_modules and packages/sdk.
const repoRoot = path.resolve(process.cwd(), "../..");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // No "N" badge over the bottom nav in local demos and recordings (errors still show).
  devIndicators: false,
  transpilePackages: ["@fade/sdk"],
  outputFileTracingRoot: repoRoot,
  // OG cards read these fonts from disk at request time; make sure they ship with the function.
  outputFileTracingIncludes: {
    "/api/og/**": [
      "./src/assets/fonts/*.ttf",
      "../../node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-{500,700}-normal.woff",
    ],
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "pbs.twimg.com" },
      { protocol: "https", hostname: "abs.twimg.com" },
      { protocol: "https", hostname: "unavatar.io" },
    ],
  },
  turbopack: {
    root: repoRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
