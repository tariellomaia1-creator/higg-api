import { syncModels, watchModels } from "./scripts/sync-models.mjs"

// Keep the model barrel + registry items in sync with generation/catalog/models/*.
syncModels()
if (process.env.NODE_ENV === "development") watchModels()

// The queue badges videos with ffmpeg (daily/brand.ts): ship the binary and
// the badge image with the functions that run it.
const BRANDING_FILES = [
  "./node_modules/@ffmpeg-installer/linux-x64/ffmpeg",
  "./daily/assets/watermark.png",
]

// Demo mode (DEMO_MODE=1): an in-process Postgres (PGlite) reads its WASM and
// data files at run time, and the sample media is copied from demo-assets/.
const DEMO_FILES = [
  "./demo-assets/**/*",
  "./node_modules/@electric-sql/pglite/package.json",
  "./node_modules/@electric-sql/pglite/dist/*.js",
  "./node_modules/@electric-sql/pglite/dist/*.cjs",
  "./node_modules/@electric-sql/pglite/dist/*.wasm",
  "./node_modules/@electric-sql/pglite/dist/*.data",
]

/** Plain JavaScript (not next.config.ts): hosts with an older glibc, such
    as Hostinger, cannot load the native SWC that compiles a TS config.
    @type {import("next").NextConfig} */
const nextConfig = {
  agentRules: false,
  serverExternalPackages: ["@electric-sql/pglite"],
  outputFileTracingIncludes: {
    "/**/*": DEMO_FILES,
    "/api/cron/tick": BRANDING_FILES,
    "/queue": BRANDING_FILES,
    "/queue/instagram": BRANDING_FILES,
    "/queue/c/[channel]": BRANDING_FILES,
  },
}

export default nextConfig
