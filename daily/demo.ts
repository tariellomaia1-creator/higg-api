import "server-only"

/** Demo mode (DEMO_MODE=1): a public showcase of the app that touches
    nothing real. The database lives inside the server process (PGlite) and
    is filled with sample data, Facebook/Instagram/kie.ai are never called
    (posting and generation are simulated), uploads are replaced by sample
    files, and files are never deleted. See daily/demo-db.ts for the data. */

export function isDemo(): boolean {
  return process.env.DEMO_MODE?.trim() === "1"
}

export const DEMO_PAGE_ID = "100000000000001"
export const DEMO_IG_ID = "170000000000001"

/** The made-up pages the demo "finds" with its made-up Meta token. */
export const DEMO_PAGES = [
  { pageId: DEMO_PAGE_ID, name: "Demo Brand", token: "demo-token-1", instagram: { id: DEMO_IG_ID, username: "demo.brand" } },
  { pageId: "200000000000002", name: "Demo Studio", token: "demo-token-2", instagram: { id: "270000000000002", username: "demo.studio" } },
  { pageId: "200000000000003", name: "Demo Café", token: "demo-token-3", instagram: { id: "270000000000003", username: "demo.cafe" } },
  { pageId: "200000000000004", name: "Demo Films", token: "demo-token-4", instagram: null },
]

/** Sample files shipped in demo-assets/ (copied to the storage folder). */
export const SAMPLE_VIDEOS = ["clip-1.mp4", "clip-2.mp4", "clip-3.mp4", "clip-4.mp4", "clip-5.mp4"]
export const SAMPLE_POSTERS = ["poster-1.jpg", "poster-2.jpg"]

/** Most waiting files a demo queue may hold. */
export const DEMO_QUEUE_LIMIT = 40

export const DEMO_RESET_HOURS = 6
