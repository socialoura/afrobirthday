export const fusionGuideSlugs = [
  "cadeau-video-60-ans",
  "cadeau-anniversaire-parents",
  "cadeau-anniversaire-derniere-minute",
  "cadeau-collegue",
  "cadeau-depart-retraite",
  "cadeau-anniversaire-mariage",
  "cadeau-anniversaire-distance",
  "exemples",
  "tarifs",
  "idees-messages",
] as const;

export type FusionGuideSlug = (typeof fusionGuideSlugs)[number];

export function isFusionGuideSlug(value: string): value is FusionGuideSlug {
  return fusionGuideSlugs.some((slug) => slug === value);
}
