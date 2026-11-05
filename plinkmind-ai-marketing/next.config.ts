import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // These packages use native binaries or WASM, so they must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "sharp", "ffmpeg-static", "unpdf", "mammoth", "pptxgenjs", "docx", "postgres"],
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
};

export default nextConfig;
