import type { Metadata } from "next"

import { BatchPlanner } from "@/components/daily/batch-planner"
import { APP_NAME } from "@/lib/app-name"

export const metadata: Metadata = { title: `Batch · ${APP_NAME}` }

export default function BatchPage() {
  return <BatchPlanner />
}
