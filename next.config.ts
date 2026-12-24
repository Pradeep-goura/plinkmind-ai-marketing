import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Set NEXT_DIST_DIR to build a second copy without touching the one that is running.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // These packages use native binaries or WASM, so they must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "sharp", "ffmpeg-static", "unpdf", "mammoth", "pptxgenjs", "docx", "postgres"],
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*", "./drizzle-main/**/*", "./scripts/speak.mjs", "./public/brand/**/*", "./node_modules/@fontsource/{anton,instrument-serif,inter-tight,space-grotesk}/files/*.woff"] },
};

export default nextConfig;
