import type { Metadata } from "next"

import { QueuePlanner } from "@/components/daily/queue-planner"
import { APP_NAME } from "@/lib/app-name"

/** Posting now may first put the behero.ge badge on a video (ffmpeg). */
export const maxDuration = 300

export const metadata: Metadata = { title: `Auto posting · Instagram · ${APP_NAME}` }

export default function InstagramQueuePage() {
  return <QueuePlanner channel="ig" />
}
