import "server-only"

import sharp from "sharp"

import { deleteStoredFile, readFile, signedReadUrl } from "./blob-server"
import { brandStoredVideo, isVerticalVideo, probeVideoUrl } from "./brand"
import { CAPTION_VARIANTS, GMONREAL_PAGE_ID, GMONREAL_TIMES, GMONREAL_VARIANTS, parseVariants } from "./caption-variants"
import { channelTarget, enablePageChannels, isBeheroChannel, listChannels } from "./channels"
import { isDemo } from "./demo"
import {
  channelMediaUrls,
  clearQueueMedia,
  countPublished,
  countQueueItems,
  insertQueueItems,
  mediaRefs,
  otherMediaRefs,
  getSetting,
  listQueuePublishing,
  listQueuedInOrder,
  nextDueQueueItem,
  nextUnbrandedVideo,
  saveQueuePublish,
  setQueueBranded,
  setQueueBrandingByUrl,
  setQueueBrandingError,
  setQueueCaption,
  setQueueSchedule,
  setSetting,
} from "./db"
import type { QueueChannel, QueueItem, QueueStatus } from "./db"
import { kieApiKey, uploadToKie } from "./kie"
import type { MetaConfig } from "./meta"
import { postToMeta } from "./publish"
import {
  DEFAULT_IG_SLOT_KINDS,
  DEFAULT_IG_TIMES,
  DEFAULT_QUEUE_TIMES,
  DEFAULT_SLOT_KINDS,
  assignSlots,
  parseSlotKinds,
  parseTimes,
} from "./queue-schedule"
import type { SlotKind } from "./queue-schedule"

export type QueueSettings = {
  enabled: boolean
  times: string[]
  deleteAfter: boolean
  /** Caption every uploaded file starts with; editable per file. */
  defaultCaption: string
  /** Which kind of file each time posts. */
  slotKinds: Record<string, SlotKind>
}

export const DEFAULT_QUEUE_CAPTION =
  "ნუ ხარჯავ დროს იმაზე, რაც უკვე იცი. 🎯\n\nbehero.ge-ზე  მათემატიკაში მასწავლებლისა და ეროვნული გამოცდისთვის:\n🎬 საგამოცდო ტესტის ვიდეოამოხსნა\n📝 ანალოგიური ტესტები სავარჯიშოდ\n🔁 ვარჯიში მხოლოდ შენს შეცდომებზე\n🎯 ვარჯიში მხოლოდ სუსტ თემებზე\n\n🎁 მოგვწერე და სცადე უფასოდ!"

export { asChannel } from "./channels"

/** Settings keys: BeHero Facebook keeps the original "queue_*" keys,
    BeHero Instagram "ig_queue_*", other pages "q_<channel>_*". */
export function queueSettingKey(channel: QueueChannel, name: string): string {
  if (channel === "fb") return `queue_${name}`
  if (channel === "ig") return `ig_queue_${name}`
  return `q_${channel}_${name}`
}

export async function readQueueSettings(channel: QueueChannel): Promise<QueueSettings> {
  const key = (name: string) => queueSettingKey(channel, name)
  const defaultTimes = channel === "ig" ? DEFAULT_IG_TIMES : DEFAULT_QUEUE_TIMES
  const defaultKinds = channel === "ig" ? DEFAULT_IG_SLOT_KINDS : channel === "fb" ? DEFAULT_SLOT_KINDS : {}
  const [enabled, times, deleteAfter, defaultCaption, slotKinds] = await Promise.all([
    getSetting(key("enabled")),
    getSetting(key("times")),
    getSetting(key("delete_after")),
    getSetting(key("default_caption")),
    getSetting(key("slot_kinds")),
  ])
  let parsedKinds: Record<string, SlotKind> = defaultKinds
  try {
    if (slotKinds) parsedKinds = parseSlotKinds(JSON.parse(slotKinds))
  } catch {
    parsedKinds = defaultKinds
  }
  let parsedTimes: string[] = []
  try {
    parsedTimes = parseTimes(times ? JSON.parse(times) : defaultTimes)
  } catch {
    parsedTimes = defaultTimes
  }
  return {
    enabled: enabled !== "off",
    times: parsedTimes.length ? parsedTimes : defaultTimes,
    deleteAfter: deleteAfter !== "off",
    defaultCaption: defaultCaption ?? (isBeheroChannel(channel) ? DEFAULT_QUEUE_CAPTION : ""),
    slotKinds: parsedKinds,
  }
}

function variantsKey(channel: QueueChannel): string {
  return isBeheroChannel(channel) ? "caption_variants" : queueSettingKey(channel, "caption_variants")
}

/** Caption rewordings: BeHero's two channels share one list (the built-in
    one until edited); every other page has its own, empty until written. */
export async function readCaptionVariants(channel: QueueChannel): Promise<string[]> {
  const stored = await getSetting(variantsKey(channel))
  if (stored) {
    try {
      const list = JSON.parse(stored)
      if (Array.isArray(list)) {
        const clean = list.filter((v): v is string => typeof v === "string" && v.trim() !== "")
        if (clean.length) return clean
      }
    } catch {
      // fall through to the default list
    }
  }
  return isBeheroChannel(channel) ? CAPTION_VARIANTS : []
}

export async function saveCaptionVariants(channel: QueueChannel, text: string): Promise<string[]> {
  const list = parseVariants(text)
  if (list.length === 0 && isBeheroChannel(channel)) throw new Error("ჩაწერე მინიმუმ ერთი caption.")
  await setSetting(variantsKey(channel), JSON.stringify(list))
  return list
}

/** The n-th caption of a channel. Instagram starts further along the list,
    so the same file posted on both channels rarely shares a caption. */
export function pickVariant(variants: string[], channel: QueueChannel, n: number): string {
  if (variants.length === 0) return ""
  const instagram = channel === "ig" || channel.startsWith("igu_")
  const offset = instagram ? Math.floor(variants.length / 2) : 0
  return variants[(n + offset) % variants.length] ?? ""
}

/** Gives the waiting items of a channel the variants in queue order,
    continuing the rotation after the posts already published. With
    `onlyPlain`, touches only items that still carry the default caption or
    none, so captions typed by hand stay. Returns how many changed. */
export async function distributeCaptionVariants(channel: QueueChannel, onlyPlain: boolean): Promise<number> {
  const [variants, settings, waiting, published] = await Promise.all([
    readCaptionVariants(channel),
    readQueueSettings(channel),
    listQueuedInOrder(channel),
    countPublished(channel),
  ])
  const plain = new Set(["", settings.defaultCaption.trim(), DEFAULT_QUEUE_CAPTION.trim()])
  let changed = 0
  for (const [index, item] of waiting.entries()) {
    if (onlyPlain && !plain.has(item.caption.trim())) continue
    const caption = pickVariant(variants, channel, published + index)
    if (caption && caption !== item.caption) {
      await setQueueCaption(item.id, caption)
      changed++
    }
  }
  return changed
}

/** One-time setup of GMonreal Studio: its page channels are switched on,
    get the English ad captions (unless captions were already written) and
    UK-friendly times (unless times were already set), and the files
    already waiting get different captions and join its Instagram queue. Retried until the token can see
    the page. */
export async function setupGmonrealOnce(): Promise<void> {
  if (await getSetting("gmonreal_setup_done")) return
  const channels = await enablePageChannels(GMONREAL_PAGE_ID)
  if (!channels) return
  for (const channel of channels) {
    if (!(await getSetting(variantsKey(channel))))
      await setSetting(variantsKey(channel), JSON.stringify(GMONREAL_VARIANTS))
    if (!(await getSetting(queueSettingKey(channel, "times"))))
      await setSetting(queueSettingKey(channel, "times"), JSON.stringify(GMONREAL_TIMES))
    await distributeCaptionVariants(channel, true)
    await rescheduleQueue(channel)
  }
  // Files already uploaded to the Facebook queue also go to Instagram.
  const [facebook, instagram] = channels
  if (facebook && instagram) await copyToChannel(instagram, await listQueuedInOrder(facebook))
  await setSetting("gmonreal_setup_done", new Date().toISOString())
}

/** One-time: BeHero Instagram goes from 10 posts a day to 5 (new default
    times and kinds), then its queue is re-timed. */
export async function applyInstagramFiveOnce(): Promise<void> {
  if (await getSetting("ig_five_per_day_done")) return
  await setSetting(queueSettingKey("ig", "times"), JSON.stringify(DEFAULT_IG_TIMES))
  await setSetting(queueSettingKey("ig", "slot_kinds"), JSON.stringify(DEFAULT_IG_SLOT_KINDS))
  await rescheduleQueue("ig")
  await setSetting("ig_five_per_day_done", new Date().toISOString())
}

/** One-time switch from one shared caption to rotating variants for files
    uploaded before variants existed. */
export async function applyCaptionVariantsOnce(): Promise<void> {
  if (await getSetting("caption_variants_applied")) return
  for (const channel of ["fb", "ig"]) await distributeCaptionVariants(channel, true)
  await setSetting("caption_variants_applied", new Date().toISOString())
}

/** Adds the given files to a channel's queue (the same stored file, no
    second upload), each with the next caption variant. Skips files the
    channel already has. Returns how many were added. */
export async function copyToChannel(
  channel: QueueChannel,
  files: Array<Pick<QueueItem, "kind" | "fileName" | "mediaUrl" | "mediaType" | "bytes" | "branding">>
): Promise<number> {
  const [known, variants, existing, settings] = await Promise.all([
    channelMediaUrls(channel),
    readCaptionVariants(channel),
    countQueueItems(channel),
    readQueueSettings(channel),
  ])
  const fresh = files.filter((file) => file.mediaUrl && !known.has(file.mediaUrl))
  if (fresh.length === 0) return 0
  await insertQueueItems(
    channel,
    fresh.map((file, index) => ({
      kind: file.kind,
      fileName: file.fileName,
      mediaUrl: file.mediaUrl!,
      mediaType: file.mediaType,
      bytes: file.bytes,
      caption: pickVariant(variants, channel, existing + index) || settings.defaultCaption,
      branding: !isBeheroChannel(channel) ? "skip" : brandingSettled(file.branding) ? file.branding : null,
    }))
  )
  await rescheduleQueue(channel)
  return fresh.length
}

/** One-time: files uploaded to the Facebook queue before uploads went to
    both channels also join the Instagram queue. */
export async function mirrorFacebookBacklogOnce(): Promise<void> {
  if (await getSetting("mirror_fb_to_ig_done")) return
  await copyToChannel("ig", await listQueuedInOrder("fb"))
  await setSetting("mirror_fb_to_ig_done", new Date().toISOString())
}

/** Gives every waiting item a posting time: videos to video slots, images
    to image slots, in queue order, starting just after now. Called after any
    change to the queue. */
export async function rescheduleQueue(channel: QueueChannel, now = new Date()): Promise<void> {
  const settings = await readQueueSettings(channel)
  const waiting = await listQueuedInOrder(channel)
  const plan = assignSlots(waiting, new Date(now.getTime() + 60_000), settings.times, settings.slotKinds)
  for (const item of waiting) {
    const at = plan.get(item.id) ?? null
    if (item.scheduledAt !== at) await setQueueSchedule(item.id, at)
  }
}

function message(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught)
}

/** Meta must download the file: a signed link for videos and JPEGs; other
    images are converted to JPEG (Instagram's only image format) and put in
    kie.ai's temporary storage. */
async function mediaForMeta(item: QueueItem): Promise<string> {
  const url = item.mediaUrl!
  const jpeg = /jpe?g/i.test(item.mediaType)
  if (item.kind === "video" || jpeg) return signedReadUrl(url)
  const key = kieApiKey()
  if (!key) throw new Error("KIE_API_KEY is not set.")
  const { bytes } = await readFile(url)
  const converted = await sharp(bytes).jpeg({ quality: 92 }).toBuffer()
  return uploadToKie(key, converted, "image/jpeg", `${item.id}.jpg`)
}


/** "done" = badged, "skip" = no badge wanted (poster, or turned off). */
export function brandingSettled(branding: string | null): boolean {
  return branding === "done" || branding === "skip"
}

/** Puts the behero.ge badge on a queued video. Returns the item with its new
    file, or throws with the reason (also saved on the item). */
export async function brandQueueItem(item: QueueItem): Promise<QueueItem> {
  if (item.kind !== "video" || brandingSettled(item.branding) || !item.mediaUrl) return item
  try {
    const branded = await brandStoredVideo(item.mediaUrl, item.fileName)
    if (!branded) {
      await setQueueBrandingByUrl(item.mediaUrl, "skip")
      return { ...item, branding: "skip" }
    }
    await setQueueBranded(item.mediaUrl, branded.url, branded.bytes)
    if ((await mediaRefs(item.mediaUrl)) === 0) await deleteStoredFile(item.mediaUrl).catch(() => undefined)
    return { ...item, mediaUrl: branded.url, bytes: branded.bytes, mediaType: "video/mp4", branding: "done" }
  } catch (caught) {
    const reason = `ლოგო ვერ დაედო: ${message(caught)}`.slice(0, 500)
    await setQueueBrandingError(item.id, reason)
    throw new Error(reason)
  }
}

/** One posting step for a queue item, to its channel only; deletes the file
    once posted when that setting is on. */
export async function advanceQueueItem(item: QueueItem): Promise<QueueStatus> {
  const target = await channelTarget(item.channel)
  if (!target) throw new Error("ეს არხი დაკავშირებული არ არის (Meta token / გვერდის წვდომა).")
  const settings = await readQueueSettings(item.channel)
  // Demo mode: mark it posted, send nothing, keep the shared sample file.
  if (isDemo()) {
    const stamp = Date.now()
    await saveQueuePublish(item.id, {
      status: "published",
      fbPostId: target.facebook ? `${target.meta.pageId}_${stamp}` : item.fbPostId,
      igContainerId: item.igContainerId,
      igMediaId: target.instagram ? `demo${stamp}` : item.igMediaId,
      error: null,
    })
    return "published"
  }
  const continuing = item.status === "publishing"
  let media: string | null = null
  if (!continuing && item.kind === "video" && !brandingSettled(item.branding)) {
    try {
      item = await brandQueueItem(item)
    } catch (caught) {
      await saveQueuePublish(item.id, {
        status: "failed",
        fbPostId: item.fbPostId,
        igContainerId: item.igContainerId,
        igMediaId: item.igMediaId,
        error: message(caught),
      })
      return "failed"
    }
  }
  if (!continuing) {
    if (!item.mediaUrl) throw new Error("ფაილი აღარ არის საცავში.")
    try {
      media = await mediaForMeta(item)
    } catch (caught) {
      await saveQueuePublish(item.id, {
        status: "failed",
        fbPostId: item.fbPostId,
        igContainerId: item.igContainerId,
        igMediaId: item.igMediaId,
        error: `ფაილის ბმული ვერ შეიქმნა: ${message(caught)}`,
      })
      return "failed"
    }
  }
  // Facebook Reels take vertical videos only; badged videos are vertical.
  let reel = true
  if (!continuing && media && target.facebook && item.kind === "video" && item.branding !== "done") {
    const size = await probeVideoUrl(media)
    reel = size === null || isVerticalVideo(size)
  }
  const outcome = await postToMeta(target.meta, {
    reel,
    kind: item.kind === "video" ? "video" : "poster",
    mediaUrl: media,
    caption: item.caption || settings.defaultCaption,
    state: { fbPostId: item.fbPostId, igContainerId: item.igContainerId, igMediaId: item.igMediaId },
    continuing,
    previousError: item.error,
    targets: { facebook: target.facebook, instagram: target.instagram },
  })
  const status: QueueStatus = outcome.status === "waiting" ? "queued" : outcome.status
  await saveQueuePublish(item.id, {
    status,
    fbPostId: outcome.fbPostId,
    igContainerId: outcome.igContainerId,
    igMediaId: outcome.igMediaId,
    error: outcome.error,
  })
  if (status === "published" && item.mediaUrl && settings.deleteAfter) {
    if ((await otherMediaRefs(item.mediaUrl, item.id)) === 0) await deleteStoredFile(item.mediaUrl).catch(() => undefined)
    await clearQueueMedia(item.id)
  }
  return status
}

/** Scheduler step for every channel: finish posts in progress, then start
    at most one due post per channel (so posts stay at least one pass apart
    even after an outage). */
export async function processQueue(
  meta: MetaConfig,
  now = new Date()
): Promise<{ published: number; notes: string[] }> {
  const report = { published: 0, notes: [] as string[] }
  try {
    await applyCaptionVariantsOnce()
    await applyInstagramFiveOnce()
    await setupGmonrealOnce()
    if (meta.igUserId) await mirrorFacebookBacklogOnce()
  } catch (caught) {
    report.notes.push(`Queue setup: ${message(caught)}`)
  }
  for (const channel of await listChannels()) {
    if (!channel.connected) continue
    const part = await processChannel(channel.id, now)
    report.published += part.published
    report.notes.push(...part.notes)
  }
  // Ahead of time: badge one more waiting video per pass, so posting
  // itself rarely has to wait for ffmpeg.
  const next = isDemo() ? null : await nextUnbrandedVideo()
  if (next) {
    try {
      await brandQueueItem(next)
    } catch (caught) {
      report.notes.push(`Queue ${next.fileName}: ${message(caught)}`)
    }
  }
  return report
}

async function processChannel(
  channel: QueueChannel,
  now: Date
): Promise<{ published: number; notes: string[] }> {
  const report = { published: 0, notes: [] as string[] }
  for (const item of await listQueuePublishing(channel)) {
    try {
      if ((await advanceQueueItem(item)) === "published") report.published++
    } catch (caught) {
      report.notes.push(`Queue ${item.fileName}: ${message(caught)}`)
    }
  }
  if (!(await readQueueSettings(channel)).enabled) return report
  const due = await nextDueQueueItem(channel, now.toISOString())
  if (due) {
    try {
      if ((await advanceQueueItem(due)) === "published") report.published++
    } catch (caught) {
      report.notes.push(`Queue ${due.fileName}: ${message(caught)}`)
    }
  }
  return report
}
