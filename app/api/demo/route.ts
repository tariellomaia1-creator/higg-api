import { NextResponse } from "next/server"

import { isDemo } from "@/daily/demo"
import { resetDemo } from "@/daily/demo-db"
import { requireSession } from "@/daily/session"

export const dynamic = "force-dynamic"

/** Whether this deployment is the public demo (the page shows a banner). */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ demo: isDemo() }, { headers: { "Cache-Control": "no-store" } })
}

/** "თავიდან დაწყება": puts the demo back to its sample data. */
export async function POST(): Promise<NextResponse> {
  if (!isDemo()) return NextResponse.json({ error: "Not a demo." }, { status: 404 })
  try {
    await requireSession()
  } catch {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 })
  }
  await resetDemo()
  return NextResponse.json({ ok: true })
}
