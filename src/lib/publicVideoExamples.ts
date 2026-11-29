import { siteMedia } from "@/lib/siteMedia";

export const publicVideoExamples = [
  { id: 1, src: siteMedia("blessing_video1.mp4"), poster: "/showcase_1-poster.webp", title: "videos.0.title" },
  { id: 2, src: siteMedia("blessing_video2.mp4"), poster: "/showcase_2.jpg", title: "videos.1.title" },
  { id: 3, src: siteMedia("blessing_video3.mp4"), poster: "/showcase_3.jpg", title: "videos.2.title" },
  { id: 4, src: siteMedia("blessing_video4.mp4"), poster: "/fusion/showcase-company.webp", title: "videos.3.title" },
] as const;
