import type { NextConfig } from "next";

// Sent with every answer. The app is never shown inside another site.
const SECURITY = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=()" },
  // Browsers ignore this on plain http, so localhost keeps working.
  { key: "Strict-Transport-Security", value: "max-age=15552000" },
];

const nextConfig: NextConfig = {
  // Set NEXT_DIST_DIR to build a second copy without touching the one that is running.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // /_next/static has a hash in every name, so Next.js already lets a CDN and browsers keep it for a year.
  // The brand files keep their names, so they are kept for a day and refreshed in the background.
  headers: async () => [
    { source: "/:path*", headers: SECURITY },
    { source: "/brand/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }] },
  ],
  // These packages use native binaries or WASM, so they must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "sharp", "ffmpeg-static", "unpdf", "mammoth", "pptxgenjs", "docx", "postgres"],
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*", "./drizzle-main/**/*", "./scripts/speak.mjs", "./public/brand/**/*", "./node_modules/@fontsource/{anton,instrument-serif,inter-tight,space-grotesk}/files/*.woff"] },
};

export default nextConfig;
