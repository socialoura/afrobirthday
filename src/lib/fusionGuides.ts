import type { AppLocale } from "@/i18n/config";
import type { FusionGuideSlug } from "./fusionGuideRoutes";

type GuideCopy = {
  label: string;
  title: string;
  introduction: string;
  sections: { title: string; text: string }[];
  questions?: { question: string; answer: string }[];
};

export type GuideMessageGroup = { label: string; messages: string[] };

type GuideCatalog = {
  guides: Record<FusionGuideSlug, GuideCopy>;
  ideas: GuideMessageGroup[];
};

// The editorial relationships and media are shared by every translation.
export const guideDetails: Record<FusionGuideSlug, {
  video?: number;
  artwork?: string;
  related: FusionGuideSlug[];
}> = {
  "cadeau-video-60-ans": {
    "video": 3,
    "related": [
      "cadeau-anniversaire-parents",
      "idees-messages",
      "tarifs"
    ]
  },
  "cadeau-anniversaire-parents": {
    "video": 3,
    "artwork": "birthday",
    "related": [
      "cadeau-video-60-ans",
      "idees-messages",
      "cadeau-anniversaire-distance"
    ]
  },
  "cadeau-anniversaire-derniere-minute": {
    "artwork": "congratulations",
    "related": [
      "tarifs",
      "idees-messages",
      "cadeau-anniversaire-distance"
    ]
  },
  "cadeau-collegue": {
    "video": 4,
    "related": [
      "cadeau-depart-retraite",
      "exemples",
      "tarifs"
    ]
  },
  "cadeau-depart-retraite": {
    "artwork": "retirement",
    "related": [
      "cadeau-collegue",
      "exemples",
      "tarifs"
    ]
  },
  "cadeau-anniversaire-mariage": {
    "artwork": "anniversary",
    "related": [
      "cadeau-anniversaire-distance",
      "exemples",
      "tarifs"
    ]
  },
  "cadeau-anniversaire-distance": {
    "video": 2,
    "related": [
      "cadeau-anniversaire-derniere-minute",
      "idees-messages",
      "exemples"
    ]
  },
  "exemples": {
    "related": [
      "cadeau-video-60-ans",
      "cadeau-collegue",
      "tarifs"
    ]
  },
  "tarifs": {
    "related": [
      "cadeau-anniversaire-derniere-minute",
      "exemples",
      "idees-messages"
    ]
  },
  "idees-messages": {
    "artwork": "birthday",
    "related": [
      "cadeau-anniversaire-parents",
      "cadeau-video-60-ans",
      "cadeau-collegue"
    ]
  }
};

export async function getFusionGuideCatalog(locale: AppLocale): Promise<GuideCatalog> {
  const { default: catalog } = await import(`../content/fusion-guides/${locale}.json`);
  return catalog;
}
