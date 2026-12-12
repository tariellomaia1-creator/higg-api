"use server"


import { deleteStoredFile, isBlobUrl as isStoredUrl, signedReadUrl } from "./blob-server"
import { parseBlocks } from "./blocks"
import { formatVariants } from "./caption-variants"
import { beheroMeta, discoverPages, listChannels, metaTokenStatus, saveExtraChannels } from "./channels"
import { DEMO_QUEUE_LIMIT, SAMPLE_POSTERS, SAMPLE_VIDEOS, isDemo } from "./demo"
import { copySample } from "./demo-db"
import type { ChannelInfo, DiscoveredPage, TokenStatus } from "./channels"
import {
  deleteQueueItem,
  getQueueItem,
  getSetting,
  listQueue,
  listQueuedInOrder,
  listQueuePublishing,
  queueStorageBytes,
  resetQueueItem,
  setQueueCaption,
  otherMediaRefs,
  setQueueBrandingByUrl,
  setQueueBrandingError,
  setQueuePosition,
  setSetting,
} from "./db"
import type { QueueChannel, QueueItem } from "./db"
import { usesVercelBlob } from "./blob"
import { storageLimitBytes } from "./config"
import { metaConfig } from "./meta"
import {
  advanceQueueItem,
  applyCaptionVariantsOnce,
  applyInstagramFiveOnce,
  asChannel,
  setupGmonrealOnce,
  copyToChannel,
  mirrorFacebookBacklogOnce,
  processQueue,
  distributeCaptionVariants,
  readCaptionVariants,
  saveCaptionVariants,
  queueSettingKey,
  readQueueSettings,
  rescheduleQueue,
} from "./queue"
import type { QueueSettings } from "./queue"
import { parseSlotKinds, parseTimes } from "./queue-schedule"
import { requireSession } from "./session"

type Result<T> = { ok: true; data: T } | { ok: false; error: string }

async function guard<T>(run: () => Promise<T>): Promise<Result<T>> {
  try {
    await requireSession()
    return { ok: true, data: await run() }
  } catch (caught) {
    return { ok: false, error: caught instanceof Error ? caught.message : String(caught) }
  }
}

const isBlobUrl = isStoredUrl

/** A not-yet-posted file still in Vercel Blob while this server keeps files
    on its own disk (after moving off Vercel): it can no longer be read. */
function isUnreachable(item: QueueItem): boolean {
  return Boolean(item.mediaUrl && !item.mediaUrl.startsWith("local:") && item.status !== "published")
}

function asId(value: unknown): string {
  if (typeof value !== "string" || !value) throw new Error("Invalid item.")
  return value
}

export type QueueView = {
  /** Public demo: nothing is really posted, uploads are replaced by samples. */
  demo: boolean
  channel: QueueChannel
  /** The open channel, and every channel for the tabs and upload targets. */
  current: ChannelInfo
  channels: ChannelInfo[]
  /** Other pages the Meta user token can post to, for the page picker. */
  pages: { list: DiscoveredPage[]; error: string | null; configured: boolean }
  /** Expiry of the Meta tokens, to renew them in time. */
  tokens: TokenStatus[]
  /** Waiting files left in Vercel Blob that this server cannot read. */
  unreachable: number
  items: QueueItem[]
  settings: QueueSettings
  lastTickAt: string | null
  /** Caption rewordings, `---`-separated (BeHero's two channels share one list). */
  captionVariants: string
  storage: { queue: number; limit: number }
}

/** Waiting files without a caption get the default one. */
async function fillEmptyQueueCaptions(channel: QueueChannel, caption: string): Promise<void> {
  if (!caption) return
  for (const item of await listQueuedInOrder(channel))
    if (!item.caption) await setQueueCaption(item.id, caption)
}

/** Demo mode has no cron: whoever has the page open runs the posting step
    (posts whose time has come are "published"). */
async function demoTick(): Promise<void> {
  const meta = await beheroMeta()
  if (meta) await processQueue(meta, new Date())
  await setSetting("last_tick_at", new Date().toISOString())
}

export async function getQueueView(channelInput: unknown): Promise<Result<QueueView>> {
  return guard(async () => {
    if (isDemo()) await demoTick()
    await applyCaptionVariantsOnce()
    await applyInstagramFiveOnce()
    await setupGmonrealOnce()
    if (metaConfig()?.igUserId) await mirrorFacebookBacklogOnce()
    const channels = await listChannels()
    const requested = asChannel(channelInput)
    const current = channels.find((entry) => entry.id === requested) ?? channels[0]!
    const channel = current.id
    await fillEmptyQueueCaptions(channel, (await readQueueSettings(channel)).defaultCaption)
    const [items, settings, lastTickAt, queueBytes, variants, pages, tokens] = await Promise.all([
      listQueue(channel),
      readQueueSettings(channel),
      getSetting("last_tick_at"),
      queueStorageBytes(),
      readCaptionVariants(channel),
      discoverPages(),
      metaTokenStatus(),
    ])
    return {
      demo: isDemo(),
      channel,
      current,
      channels,
      pages: { list: pages.pages, error: pages.error, configured: pages.configured },
      tokens,
      unreachable: usesVercelBlob() ? 0 : items.filter((item) => isUnreachable(item)).length,
      items,
      settings,
      lastTickAt,
      captionVariants: formatVariants(variants),
      storage: { queue: queueBytes, limit: storageLimitBytes() },
    }
  })
}

/** Adds uploaded files to a channel's queue and to the `alsoChannels`
    queues too (same stored file, own caption and times per channel). */
export async function addQueueFiles(
  channelInput: unknown,
  files: Array<{ url: unknown; mediaType: unknown; bytes: unknown; fileName: unknown }>,
  alsoChannels?: unknown
): Promise<Result<number>> {
  return guard(async () => {
    const channel = asChannel(channelInput)
    if (!Array.isArray(files) || files.length === 0) throw new Error("No files.")
    const rows = files.map((file) => {
      if (typeof file.url !== "string" || !isBlobUrl(file.url)) throw new Error("Upload the file again.")
      const mediaType = typeof file.mediaType === "string" ? file.mediaType : ""
      return {
        kind: mediaType.startsWith("video/") ? ("video" as const) : ("image" as const),
        fileName: typeof file.fileName === "string" ? file.fileName.slice(0, 200) : "",
        mediaUrl: file.url,
        mediaType,
        bytes: Math.max(0, Number(file.bytes) || 0),
        branding: null,
      }
    })
    const known = new Set((await listChannels()).map((entry) => entry.id))
    const extra = Array.isArray(alsoChannels)
      ? alsoChannels.filter((id): id is string => typeof id === "string" && known.has(id) && id !== channel)
      : []
    for (const target of [channel, ...new Set(extra)]) await copyToChannel(target, rows)
    return rows.length
  })
}

export async function saveQueueCaption(id: unknown, caption: unknown): Promise<Result<null>> {
  return guard(async () => {
    await setQueueCaption(asId(id), typeof caption === "string" ? caption.trim().slice(0, 2200) : "")
    return null
  })
}

/** Moves a waiting item one place up or down and re-times the queue. */
export async function moveQueueItem(id: unknown, direction: unknown): Promise<Result<null>> {
  return guard(async () => {
    const item = await getQueueItem(asId(id))
    if (!item) return null
    const waiting = await listQueuedInOrder(item.channel)
    const index = waiting.findIndex((item) => item.id === id)
    const target = index + (direction === "up" ? -1 : 1)
    if (index < 0 || target < 0 || target >= waiting.length) return null
    const a = waiting[index]!
    const b = waiting[target]!
    await setQueuePosition(a.id, b.position)
    await setQueuePosition(b.id, a.position)
    await rescheduleQueue(item.channel)
    return null
  })
}

export async function removeQueueItem(id: unknown): Promise<Result<null>> {
  return guard(async () => {
    const removed = await deleteQueueItem(asId(id))
    if (removed?.mediaUrl && isBlobUrl(removed.mediaUrl) && (await otherMediaRefs(removed.mediaUrl, removed.id)) === 0)
      await deleteStoredFile(removed.mediaUrl).catch(() => undefined)
    if (removed) await rescheduleQueue(removed.channel)
    return null
  })
}

/** Gives the waiting items captions in queue order from `---` blocks. */
export async function applyQueueCaptions(
  channelInput: unknown,
  text: unknown,
  onlyEmpty: unknown
): Promise<Result<number>> {
  return guard(async () => {
    const blocks = parseBlocks(typeof text === "string" ? text : "")
    const targets = (await listQueuedInOrder(asChannel(channelInput))).filter((item) => onlyEmpty !== true || !item.caption)
    let applied = 0
    for (const [index, item] of targets.entries()) {
      const caption = blocks[index]
      if (!caption) break
      await setQueueCaption(item.id, caption.slice(0, 2200))
      applied++
    }
    return applied
  })
}

export async function saveQueueSettings(channelInput: unknown, input: {
  enabled: unknown
  times: unknown
  deleteAfter: unknown
  defaultCaption?: unknown
  slotKinds?: unknown
}): Promise<Result<QueueSettings>> {
  return guard(async () => {
    const times = parseTimes(input.times)
    if (times.length === 0) throw new Error("ჩაწერე მინიმუმ ერთი საათი, მაგ. 10:00.")
    const channel = asChannel(channelInput)
    const key = (name: string) => queueSettingKey(channel, name)
    await setSetting(key("enabled"), input.enabled === false ? "off" : "on")
    await setSetting(key("times"), JSON.stringify(times))
    await setSetting(key("delete_after"), input.deleteAfter === false ? "off" : "on")
    if (input.slotKinds !== undefined)
      await setSetting(key("slot_kinds"), JSON.stringify(parseSlotKinds(input.slotKinds)))
    if (typeof input.defaultCaption === "string") {
      const caption = input.defaultCaption.trim().slice(0, 2200)
      await setSetting(key("default_caption"), caption)
      await fillEmptyQueueCaptions(channel, caption)
    }
    await rescheduleQueue(channel)
    return readQueueSettings(channel)
  })
}

/** Posts one item now, ahead of its time. */
export async function publishQueueItemNow(id: unknown): Promise<Result<string>> {
  return guard(async () => {
    const item = await getQueueItem(asId(id))
    if (!item) throw new Error("Item not found.")
    if (item.status !== "queued") throw new Error("ეს უკვე ქვეყნდება ან გამოქვეყნებულია.")
    const status = await advanceQueueItem(item)
    await rescheduleQueue(item.channel)
    return status
  })
}

export async function retryQueueItem(id: unknown): Promise<Result<null>> {
  return guard(async () => {
    const item = await getQueueItem(asId(id))
    if (!item) return null
    await resetQueueItem(item.id)
    if (item.branding && item.branding !== "done" && item.branding !== "skip") await setQueueBrandingError(item.id, null)
    await rescheduleQueue(item.channel)
    return null
  })
}

/** Moves posts that are still processing (Instagram Reels) forward while
    the page is open. Starts nothing new. */
export async function refreshQueuePublishing(): Promise<Result<null>> {
  return guard(async () => {
    for (const channel of await listChannels()) {
      if (!channel.connected) continue
      for (const item of await listQueuePublishing(channel.id)) await advanceQueueItem(item)
    }
    return null
  })
}

/** Saves a channel's caption rewordings (BeHero's two channels share one list). */
export async function saveQueueCaptionVariants(channelInput: unknown, text: unknown): Promise<Result<number>> {
  return guard(
    async () => (await saveCaptionVariants(asChannel(channelInput), typeof text === "string" ? text : "")).length
  )
}

/** Switches other pages' channels on or off (ids "fbp_…" / "igu_…"). */
export async function saveQueueChannels(ids: unknown): Promise<Result<null>> {
  return guard(async () => {
    await saveExtraChannels(ids)
    return null
  })
}

/** Gives the waiting files of a channel different captions from the list,
    in queue order. `onlyPlain` keeps captions typed by hand. */
export async function redistributeQueueCaptions(channelInput: unknown, onlyPlain: unknown): Promise<Result<number>> {
  return guard(() => distributeCaptionVariants(asChannel(channelInput), onlyPlain === true))
}

/** Turns the behero.ge badge off or back on for a video not yet badged
    (both channels' copies of the file follow). */
export async function setQueueItemBadge(id: unknown, wanted: unknown): Promise<Result<null>> {
  return guard(async () => {
    const item = await getQueueItem(asId(id))
    if (!item?.mediaUrl || item.kind !== "video") return null
    if (item.branding === "done") throw new Error("ლოგო უკვე დადებულია; მოსახსნელად ვიდეო თავიდან ატვირთე.")
    await setQueueBrandingByUrl(item.mediaUrl, wanted === true ? null : "skip")
    return null
  })
}

/** A short-lived direct link to a queued file, so the browser plays it
    straight from storage when asked, not through this site's server (which
    would count the file twice against the bandwidth limits). */
export async function queueMediaLink(id: unknown): Promise<Result<string>> {
  return guard(async () => {
    const item = await getQueueItem(asId(id))
    if (!item?.mediaUrl) throw new Error("ფაილი აღარ არის საცავში.")
    return signedReadUrl(item.mediaUrl, 1)
  })
}

/** Removes, from every queue, waiting files that stayed behind in Vercel
    Blob and cannot be read here; they need uploading again. */
export async function removeUnreachableQueueItems(): Promise<Result<number>> {
  return guard(async () => {
    if (usesVercelBlob()) return 0
    let removed = 0
    for (const channel of await listChannels())
      for (const item of await listQueue(channel.id))
        if (isUnreachable(item)) {
          await deleteQueueItem(item.id)
          removed++
        }
    for (const channel of await listChannels()) await rescheduleQueue(channel.id)
    return removed
  })
}

/** Demo only: adds a sample video or poster to the open queue (and the
    other ticked channels), in place of uploading a file. */
export async function addDemoSample(
  channelInput: unknown,
  kindInput: unknown,
  alsoChannels?: unknown
): Promise<Result<number>> {
  return guard(async () => {
    if (!isDemo()) throw new Error("Only in the demo.")
    const channel = asChannel(channelInput)
    const kind = kindInput === "image" ? "image" : "video"
    const known = new Set((await listChannels()).map((entry) => entry.id))
    const extra = Array.isArray(alsoChannels)
      ? alsoChannels.filter((id): id is string => typeof id === "string" && known.has(id) && id !== channel)
      : []
    const targets = [channel, ...new Set(extra)]
    for (const target of targets)
      if ((await listQueuedInOrder(target)).length >= DEMO_QUEUE_LIMIT)
        throw new Error(`დემოში რიგში მაქსიმუმ ${DEMO_QUEUE_LIMIT} ფაილია. დააჭირე „თავიდან დაწყებას“.`)
    const assets = kind === "video" ? SAMPLE_VIDEOS : SAMPLE_POSTERS
    const asset = assets[Math.floor(Math.random() * assets.length)] ?? assets[0]!
    const stamp = Date.now()
    const label = kind === "video" ? `sample-${stamp % 1000}.mp4` : `sample-${stamp % 1000}.jpg`
    for (const target of targets) {
      const copy = await copySample(asset, `added-${stamp}-${target}-${asset}`)
      await copyToChannel(target, [
        {
          kind,
          fileName: label,
          mediaUrl: copy.url,
          mediaType: kind === "video" ? "video/mp4" : "image/jpeg",
          bytes: copy.bytes,
          branding: null,
        },
      ])
    }
    return targets.length
  })
}
