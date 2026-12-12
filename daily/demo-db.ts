import "server-only"

import type { PGlite } from "@electric-sql/pglite"
import { copyFile, mkdir, readdir, rm, stat } from "node:fs/promises"
import path from "node:path"

import { DEMO_RESET_HOURS, SAMPLE_POSTERS, SAMPLE_VIDEOS } from "./demo"
import { storageRoot } from "./local-storage"

/** The demo's database: Postgres running inside this process (PGlite), with
    the app's own schema, filled with sample data. It starts again from the
    sample data whenever the server restarts, every few hours, and when a
    visitor presses "თავიდან დაწყება". Kept on globalThis so every route
    bundle shares one instance. */

type Run = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>
type State = { pg: PGlite; sql: Run; seededAt: number; ready: Promise<void> }

const holder = globalThis as unknown as { __demoDb?: State }

/** The same value types the Neon driver gives the app: 64-bit integers,
    numerics and dates as plain text; timestamps as Date. */
const RAW = (value: string) => value
const PARSERS = { 20: RAW, 1082: RAW, 1700: RAW }

function adapter(pg: PGlite): Run {
  return async (strings, ...values) => {
    let text = strings[0] ?? ""
    for (let index = 0; index < values.length; index++) text += `$${index + 1}${strings[index + 1] ?? ""}`
    return (await pg.query(text, values)).rows as unknown[]
  }
}

function assetDir(): string {
  return path.join(process.cwd(), "demo-assets")
}

function demoDir(): string {
  return path.join(storageRoot(), "demo")
}

const url = (name: string) => `local:demo/${name}`
const q = (value: string) => `'${value.replace(/'/g, "''")}'`

/** Copies the sample files into the storage folder; returns their sizes. */
async function copyAssets(): Promise<Record<string, number>> {
  await mkdir(demoDir(), { recursive: true })
  for (const name of await readdir(demoDir()).catch(() => [] as string[]))
    if (name.startsWith("added-")) await rm(path.join(demoDir(), name), { force: true })
  const sizes: Record<string, number> = {}
  for (const name of await readdir(assetDir())) {
    const target = path.join(demoDir(), name)
    await copyFile(path.join(assetDir(), name), target)
    sizes[name] = (await stat(target)).size
  }
  return sizes
}

/** Where a sample file lives and how big it is, for rows added later. */
export async function copySample(asset: string, copyName: string): Promise<{ url: string; bytes: number }> {
  await mkdir(demoDir(), { recursive: true })
  const target = path.join(demoDir(), copyName)
  await copyFile(path.join(assetDir(), asset), target)
  return { url: url(copyName), bytes: (await stat(target)).size }
}

type QueueSeed = {
  channel: string
  kind: "video" | "image"
  file: string
  asset: string
  caption: string
  /** SQL for the posting time. */
  when: string
  branding: string | null
}

const SOON = (minutes: number) => `now() + interval '${minutes} minutes'`
const AT = (day: number, time: string) => `tt(${day}, '${time}')`

function queueSeeds(): QueueSeed[] {
  const rows: QueueSeed[] = []
  const add = (channel: string, kind: "video" | "image", file: string, asset: string, caption: string, when: string, branding: string | null = null) =>
    rows.push({ channel, kind, file, asset, caption, when, branding })
  // Demo Brand · Facebook: 15 files over three days.
  add("fb", "video", "lesson-01.mp4", "clip-1.mp4", "Tired of re-solving what you already know? 🎯\n\nPractice only where you make mistakes.\n🎁 Message us to try it free!", SOON(2), "done")
  add("fb", "image", "poster-01.jpg", "poster-1.jpg", "Exam coming up? ⏳ Spend the time wisely.\n\n🎁 Message us to try it free!", AT(1, "13:00"))
  add("fb", "video", "lesson-02.mp4", "clip-2.mp4", "Smart practice beats more practice. 🧠\n\n🎁 Try it free!", AT(1, "17:00"))
  add("fb", "image", "poster-02.jpg", "poster-2.jpg", "Fewer repeats, better results. 📈", AT(1, "21:00"))
  add("fb", "video", "lesson-03.mp4", "clip-3.mp4", "Which topics cost you points? 📉\n\n🎁 Try it free!", AT(1, "23:00"), "skip")
  add("fb", "video", "lesson-04.mp4", "clip-4.mp4", "Prepare at your own pace. 🚀", AT(2, "10:00"))
  add("fb", "image", "poster-03.jpg", "poster-1.jpg", "Weekly plan: three topics, one hour. ✅", AT(2, "13:00"))
  add("fb", "video", "lesson-05.mp4", "clip-5.mp4", "One mistake, one lesson. 🔁", AT(2, "17:00"))
  add("fb", "image", "poster-04.jpg", "poster-2.jpg", "Focus on your weak topics. 🎯", AT(2, "21:00"))
  add("fb", "video", "lesson-06.mp4", "clip-1.mp4", "Study less, remember more. 🧠", AT(2, "23:00"))
  add("fb", "video", "lesson-07.mp4", "clip-2.mp4", "Tip of the day: start with the hardest topic. 💡", AT(3, "10:00"))
  add("fb", "image", "poster-05.jpg", "poster-1.jpg", "Ready for the exam? Check your progress. 📊", AT(3, "13:00"))
  add("fb", "video", "lesson-08.mp4", "clip-3.mp4", "Five minutes a day adds up. ⏱️", AT(3, "17:00"))
  add("fb", "image", "poster-06.jpg", "poster-2.jpg", "Your plan for tomorrow. 📅", AT(3, "21:00"))
  add("fb", "video", "lesson-09.mp4", "clip-4.mp4", "Celebrate the small wins. 🏆", AT(3, "23:00"))
  // Demo Brand · Instagram.
  add("ig", "video", "lesson-01.mp4", "clip-1.mp4", "Which topics cost you points? 📉\n\n🎁 Message us to try it free!", SOON(4), "done")
  add("ig", "video", "lesson-02.mp4", "clip-2.mp4", "Prepare at your own pace. 🚀", AT(1, "12:30"))
  add("ig", "image", "poster-01.jpg", "poster-1.jpg", "Exam coming up? ⏳", AT(1, "15:30"))
  add("ig", "video", "lesson-03.mp4", "clip-3.mp4", "Smart practice beats more practice. 🧠", AT(1, "19:30"))
  add("ig", "video", "lesson-04.mp4", "clip-4.mp4", "One mistake, one lesson. 🔁", AT(1, "22:00"))
  // Other pages.
  add("igu_270000000000002", "video", "promo-01.mp4", "clip-4.mp4", 'Your business deserves an ad people stop scrolling for. 🎬\n\n✔️ 30-second vertical video\n✔️ Script, visuals, voiceover and music\n\nMessage us "AD" to start. 👇', AT(1, "12:00"), "skip")
  add("igu_270000000000002", "video", "promo-02.mp4", "clip-5.mp4", "No crew. No shoot day. No stress. 🙌", AT(1, "16:30"), "skip")
  add("fbp_200000000000002", "video", "promo-01.mp4", "clip-4.mp4", "What if your next ad looked like a movie trailer? 🎥", AT(1, "12:00"), "skip")
  add("fbp_200000000000002", "video", "promo-02.mp4", "clip-5.mp4", "Big-brand ads, local-business price. 💡", AT(1, "16:30"), "skip")
  add("fbp_200000000000003", "image", "menu-special.jpg", "poster-2.jpg", "Fresh today: our new seasonal menu. ☕", AT(1, "09:00"), "skip")
  return rows
}

function seedSql(sizes: Record<string, number>): string {
  const out: string[] = []
  out.push(`CREATE OR REPLACE FUNCTION tt(d int, hm text) RETURNS timestamptz LANGUAGE sql AS $$
    SELECT ((date_trunc('day', now() at time zone 'Asia/Tbilisi') + (d || ' day')::interval + hm::time) at time zone 'Asia/Tbilisi') $$;`)
  out.push(`INSERT INTO daily_settings (key, value) VALUES
    ('extra_channels', ${q(JSON.stringify([
      { id: "fbp_200000000000002", label: "Demo Studio · Facebook", pageId: "200000000000002" },
      { id: "igu_270000000000002", label: "Demo Studio · Instagram (@demo.studio)", pageId: "200000000000002" },
      { id: "fbp_200000000000003", label: "Demo Café · Facebook", pageId: "200000000000003" },
    ]))}),
    ('queue_default_caption', ${q("Practice smarter, not harder. 🎯\n\n🎁 Message us to try it free!")}),
    ('ig_queue_default_caption', ${q("Practice smarter, not harder. 🎯\n\n🎁 Message us to try it free!")}),
    ('caption_variants', ${q(JSON.stringify([
      "Tired of re-solving what you already know? 🎯\n\nPractice only where you make mistakes.\n🎁 Message us to try it free!",
      "Exam coming up? ⏳ Spend the time wisely.\n\n✅ Practice tests\n✅ Video solutions\n🎁 Try it free!",
      "Smart practice beats more practice. 🧠\n\n🔁 Practice on your own mistakes\n🎯 Focus on weak topics\n🎁 Message us to try it free!",
    ]))}),
    ('caption_footer', ${q("Try it free 👉 example.com\n#autopostdaily")}),
    ('caption_footer_applied', ${q("Try it free 👉 example.com\n#autopostdaily")}),
    ('caption_variants_applied', 'demo'), ('ig_five_per_day_done', 'demo'),
    ('gmonreal_setup_done', 'demo'), ('mirror_fb_to_ig_done', 'demo');`)
  let position = 0
  const rows = queueSeeds().map((row) => {
    position += 1
    const media = row.kind === "video" ? "video/mp4" : "image/jpeg"
    const facebook = row.channel === "fb" || row.channel.startsWith("fbp_")
    return `(${q(row.channel)}, ${position}, ${q(row.kind)}, ${q(row.file)}, ${q(url(row.asset))}, ${q(media)}, ${sizes[row.asset] ?? 0}, ${q(row.caption)}, ${facebook}, ${!facebook}, ${row.when}, 'queued', ${row.branding ? q(row.branding) : "NULL"})`
  })
  out.push(`INSERT INTO post_queue (channel, position, kind, file_name, media_url, media_type, bytes, caption, to_facebook, to_instagram, scheduled_at, status, branding) VALUES ${rows.join(",\n")};`)
  out.push(`INSERT INTO post_queue (channel, position, kind, file_name, media_url, media_type, bytes, caption, to_facebook, to_instagram, scheduled_at, status, fb_post_id, ig_media_id, published_at, branding) VALUES
    ('fb', 0, 'video', 'lesson-00.mp4', NULL, 'video/mp4', 0, 'Smart practice beats more practice. 🧠', true, false, tt(0,'10:00'), 'published', '100000000000001_1001', NULL, tt(0,'10:00'), 'done'),
    ('fb', 0, 'image', 'poster-00.jpg', NULL, 'image/jpeg', 0, 'Fewer repeats, better results. 📈', true, false, tt(0,'13:00'), 'published', '100000000000001_1002', NULL, tt(0,'13:00'), 'skip'),
    ('ig', 0, 'video', 'lesson-00.mp4', NULL, 'video/mp4', 0, 'Prepare at your own pace. 🚀', false, true, tt(0,'09:30'), 'published', NULL, '17900000000000001', tt(0,'09:30'), 'done');`)
  const today = `(now() at time zone 'Asia/Tbilisi')::date`
  out.push(`INSERT INTO daily_items (day, kind, slot, prompt, caption, start_image_url, start_image_bytes, status, result_url, result_bytes, publish_status, credits_used, submitted_at, completed_at) VALUES
    (${today}, 'video', 0, ${q('A friendly teacher at a whiteboard explains fractions with a smile, handheld camera, warm classroom light, she says: "Let\'s split it into equal parts."')}, ${q("Fractions made simple. 🎓\n\nTry it free!")}, ${q(url("poster-2.jpg"))}, ${sizes["poster-2.jpg"] ?? 0}, 'ready', ${q(url("clip-1.mp4"))}, ${sizes["clip-1.mp4"] ?? 0}, 'waiting', 30, now() - interval '40 minutes', now() - interval '35 minutes'),
    (${today}, 'poster', 0, 'Bright square poster, bold headline "Practice smarter", simple icons of a pencil and a chart, yellow background', ${q("Practice smarter, not harder. 📈")}, NULL, 0, 'ready', ${q(url("poster-1.jpg"))}, ${sizes["poster-1.jpg"] ?? 0}, 'waiting', 12, now() - interval '30 minutes', now() - interval '28 minutes'),
    (${today} + 1, 'video', 0, 'A student celebrates after solving a hard problem, cinematic close-up, natural light', ${q("Small wins add up. 🏆")}, ${q(url("poster-2.jpg"))}, ${sizes["poster-2.jpg"] ?? 0}, 'pending', NULL, 0, 'waiting', 0, NULL, NULL),
    (${today} + 1, 'poster', 0, 'Clean poster with a checklist and the text "Weekly plan"', ${q("Your weekly plan, ready. ✅")}, NULL, 0, 'pending', NULL, 0, 'waiting', 0, NULL, NULL);`)
  return out.join("\n")
}

async function seed(state: State): Promise<void> {
  const sizes = await copyAssets()
  await state.pg.exec("TRUNCATE post_queue, daily_items, daily_settings")
  await state.pg.exec(seedSql(sizes))
  state.seededAt = Date.now()
}

/** The demo database as a Neon-style `sql` tag, created and filled on first
    use. `createSchema` is the app's own schema setup. */
export async function demoClient<T>(createSchema: (sql: T) => Promise<void>): Promise<T> {
  let state = holder.__demoDb
  if (!state) {
    // Loaded only when the demo runs: the real site never pays for it.
    const { PGlite: Database } = await import("@electric-sql/pglite")
    const pg = new Database({ parsers: PARSERS })
    const created: State = { pg, sql: adapter(pg), seededAt: 0, ready: Promise.resolve() }
    created.ready = (async () => {
      await createSchema(created.sql as unknown as T)
      await seed(created)
    })().catch((error: unknown) => {
      holder.__demoDb = undefined
      throw error
    })
    holder.__demoDb = created
    state = created
  }
  await state.ready
  if (Date.now() - state.seededAt > DEMO_RESET_HOURS * 3600_000) {
    state.ready = seed(state)
    await state.ready
  }
  return state.sql as unknown as T
}

/** A sample "generated" result (the demo makes nothing for real). */
export async function demoResult(kind: "video" | "image"): Promise<{ url: string; bytes: number }> {
  const names = kind === "video" ? SAMPLE_VIDEOS : SAMPLE_POSTERS
  const name = names[Math.floor(Math.random() * names.length)] ?? names[0]!
  return { url: url(name), bytes: (await stat(path.join(demoDir(), name))).size }
}

/** Puts the demo back to its sample data. */
export async function resetDemo(): Promise<void> {
  const state = holder.__demoDb
  if (!state) return
  await state.ready
  if (Date.now() - state.seededAt < 10_000) return // just reset: ignore repeated presses
  state.ready = seed(state)
  await state.ready
}
