"use client"

import { Loader2, RotateCcw } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"

/** Shown on every page of the public demo (DEMO_MODE=1): nothing is really
    posted, and the sample data can be reset. Renders nothing elsewhere. */
export function DemoBanner() {
  const [demo, setDemo] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    void fetch("/api/demo", { cache: "no-store" })
      .then((response) => response.json() as Promise<{ demo?: boolean }>)
      .then((data) => {
        if (live) setDemo(data.demo === true)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  if (!demo) return null

  async function reset() {
    setBusy(true)
    await fetch("/api/demo", { method: "POST" }).catch(() => undefined)
    window.location.reload()
  }

  return (
    <div
      role="note"
      className="fixed right-3 bottom-3 left-3 z-50 mx-auto flex max-w-xl flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-2xl border border-border bg-card/95 px-4 py-2 text-xs shadow-lg backdrop-blur sm:left-auto sm:mx-0"
    >
      <span>
        <strong className="font-semibold">დემო ვერსია</strong> · რეალურად არაფერი იპოსტება, მონაცემები სატესტოა
      </span>
      <Button size="sm" variant="secondary" onClick={() => void reset()} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} თავიდან დაწყება
      </Button>
    </div>
  )
}
