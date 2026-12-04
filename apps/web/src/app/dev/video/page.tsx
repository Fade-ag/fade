import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { VideoLab } from "@/components/video/dev/VideoLab";

export const metadata: Metadata = { title: "VIDEO NEWS LAB", robots: { index: false, follow: false } };

/** Dev-only lab for the video news reels and the X post embed. 404 in production. */
export default function VideoDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <VideoLab />;
}
