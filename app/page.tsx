import type { Metadata } from "next"

import { DailyPlanner } from "@/components/daily/daily-planner"
import { APP_NAME } from "@/lib/app-name"

export const metadata: Metadata = { title: APP_NAME }

export default function Page() {
  return <DailyPlanner appName={APP_NAME} />
}
