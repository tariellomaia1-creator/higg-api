import type { Metadata } from "next"

import { Gallery } from "@/components/daily/gallery"
import { APP_NAME } from "@/lib/app-name"

export const metadata: Metadata = { title: `გალერეა · ${APP_NAME}` }

export default function GalleryPage() {
  return <Gallery />
}
