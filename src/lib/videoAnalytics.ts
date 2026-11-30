import { ANALYTICS_EVENTS, captureEvent } from "@/lib/analyticsEvents";

const reportedPreviews = new WeakSet<HTMLVideoElement>();

export function trackPreviewPlayback(video: HTMLVideoElement, location: string, videoId: string) {
  if (reportedPreviews.has(video)) return;
  reportedPreviews.add(video);
  captureEvent(ANALYTICS_EVENTS.SHOWCASE_VIDEO_PLAYED, { location, video_id: videoId });
}
