import "server-only"

import { del, get, issueSignedToken, presignUrl, put } from "@vercel/blob"

import { isDemo } from "./demo"
import {
  deleteLocalFile,
  isLocalUrl,
  localStorageEnabled,
  openLocalFile,
  signedLocalUrl,
  storeLocalFile,
} from "./local-storage"

/** Vercel Blob helpers that work whether the store was created public or
    private. Newer stores are often private: their URLs cannot be opened by a
    browser or by kie.ai, so reads go through the SDK and the browser gets the
    file through /api/daily/media. */

/** A file this app stored: in Vercel Blob, or on the server's disk
    ("local:…", see daily/local-storage.ts). */
export function isBlobUrl(value: string): boolean {
  if (isLocalUrl(value)) return true
  try {
    const url = new URL(value)
    return (
      url.protocol === "https:" &&
      url.hostname.endsWith(".blob.vercel-storage.com")
    )
  } catch {
    return false
  }
}

/** Stores a file, public if the store allows it, otherwise private. */
export async function storeFile(
  pathname: string,
  body: Buffer,
  contentType: string
): Promise<string> {
  if (localStorageEnabled()) return storeLocalFile(pathname, body)
  try {
    const blob = await put(pathname, body, {
      access: "public",
      contentType,
      addRandomSuffix: true,
      multipart: body.length > 50 * 1024 * 1024,
    })
    return blob.url
  } catch (publicError) {
    try {
      const blob = await put(pathname, body, {
        access: "private",
        contentType,
        addRandomSuffix: true,
        multipart: body.length > 50 * 1024 * 1024,
      })
      return blob.url
    } catch {
      throw publicError
    }
  }
}

/** Opens a stored file for reading, trying a private read first (it also
    works for this store's public files) and a plain public fetch last. */
export async function openFile(
  url: string,
  range?: string | null
): Promise<Response> {
  if (isLocalUrl(url)) return openLocalFile(url, range)
  const headers = range ? { Range: range } : undefined
  for (const access of ["private", "public"] as const) {
    try {
      const result = await get(url, { access, ...(headers ? { headers } : {}) })
      if (result && result.stream) {
        const status = result.headers.get("content-range") ? 206 : 200
        const copied = new Headers()
        result.headers.forEach((value, name) => copied.set(name, value))
        return new Response(result.stream, { status, headers: copied })
      }
    } catch {
      // Try the next way of reading.
    }
  }
  const response = await fetch(url, {
    cache: "no-store",
    ...(headers ? { headers } : {}),
  })
  if (!response.ok) throw new Error(`Stored file is not readable (${response.status}).`)
  return response
}

export async function readFile(
  url: string
): Promise<{ bytes: Buffer; contentType: string }> {
  const response = await openFile(url)
  const bytes = Buffer.from(await response.arrayBuffer())
  return {
    bytes,
    contentType:
      response.headers.get("content-type")?.split(";")[0]?.trim() ||
      "application/octet-stream",
  }
}

/** A URL anyone (Meta, kie.ai) can download for a limited time, without
    copying the file. Public stores already have public URLs. */
export async function signedReadUrl(url: string, hours = 12): Promise<string> {
  if (isLocalUrl(url)) return signedLocalUrl(url, hours)
  const parsed = new URL(url)
  if (parsed.hostname.includes(".public.")) return url
  const pathname = decodeURIComponent(parsed.pathname.replace(/^\//, ""))
  const validUntil = Date.now() + hours * 60 * 60 * 1000
  const token = await issueSignedToken({ pathname, operations: ["get"], validUntil })
  const { presignedUrl } = await presignUrl(token, {
    operation: "get",
    pathname,
    validUntil,
    access: "private",
  })
  return presignedUrl
}

/** Deletes a stored file (Blob or local disk); missing files are ignored. */
export async function deleteStoredFile(url: string | string[]): Promise<void> {
  if (isDemo()) return // the demo's sample files are shared; never delete them
  const list = Array.isArray(url) ? url : [url]
  const local = list.filter(isLocalUrl)
  const remote = list.filter((entry) => !isLocalUrl(entry))
  await Promise.all(local.map((entry) => deleteLocalFile(entry).catch(() => undefined)))
  if (remote.length) await del(remote).catch(() => undefined)
}
