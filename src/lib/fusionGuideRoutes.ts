import type { AppLocale } from "@/i18n/config";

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
type SlugTuple<T extends readonly string[]> = { [Index in keyof T]: string };
type LocalizedSlugs = SlugTuple<typeof fusionGuideSlugs>;

const guideSlugsByLocale = {
  fr: fusionGuideSlugs,
  en: ["60th-birthday-video-gift", "birthday-video-for-mom-or-dad", "last-minute-birthday-gift", "video-gift-for-a-coworker", "retirement-video-gift", "wedding-anniversary-video-gift", "long-distance-birthday-gift", "video-examples", "pricing", "birthday-message-ideas"],
  es: ["regalo-video-60-cumpleanos", "video-cumpleanos-mama-papa", "regalo-cumpleanos-ultimo-minuto", "regalo-para-un-companero", "regalo-video-jubilacion", "video-aniversario-de-boda", "regalo-cumpleanos-a-distancia", "ejemplos-de-videos", "precios", "ideas-mensajes-cumpleanos"],
  de: ["videogeschenk-zum-60-geburtstag", "geburtstagsvideo-fuer-mama-oder-papa", "last-minute-geburtstagsgeschenk", "videogeschenk-fuer-kollegen", "videogeschenk-zum-ruhestand", "videogeschenk-zum-hochzeitstag", "geburtstagsgeschenk-aus-der-ferne", "video-beispiele", "preise", "ideen-fuer-geburtstagsgruesse"],
  it: ["video-regalo-60-anni", "video-compleanno-mamma-papa", "regalo-compleanno-ultimo-minuto", "regalo-per-un-collega", "video-regalo-pensionamento", "video-anniversario-di-matrimonio", "regalo-compleanno-a-distanza", "esempi-video", "prezzi", "idee-messaggi-di-compleanno"],
  pt: ["video-de-presente-60-anos", "video-aniversario-mae-pai", "presente-aniversario-ultima-hora", "presente-para-colega", "video-de-presente-aposentadoria", "video-aniversario-de-casamento", "presente-aniversario-a-distancia", "exemplos-de-videos", "precos", "ideias-mensagens-de-aniversario"],
  nl: ["videocadeau-60e-verjaardag", "verjaardagsvideo-voor-mama-of-papa", "last-minute-verjaardagscadeau", "videocadeau-voor-collega", "videocadeau-voor-pensioen", "video-voor-huwelijksjubileum", "verjaardagscadeau-op-afstand", "video-voorbeelden", "prijzen", "ideeen-voor-verjaardagswensen"],
  ar: ["هدية-فيديو-لعيد-الميلاد-الستين", "فيديو-عيد-ميلاد-للأم-أو-الأب", "هدية-عيد-ميلاد-في-اللحظة-الأخيرة", "هدية-فيديو-لزميل-العمل", "هدية-فيديو-للتقاعد", "فيديو-ذكرى-الزواج", "هدية-عيد-ميلاد-عن-بعد", "أمثلة-فيديو", "الأسعار", "أفكار-رسائل-عيد-الميلاد"],
  hi: ["60वें-जन्मदिन-का-वीडियो-उपहार", "माँ-या-पापा-के-लिए-जन्मदिन-वीडियो", "आखिरी-मिनट-का-जन्मदिन-उपहार", "सहकर्मी-के-लिए-वीडियो-उपहार", "सेवानिवृत्ति-का-वीडियो-उपहार", "शादी-की-सालगिरह-का-वीडियो", "दूर-से-जन्मदिन-का-उपहार", "वीडियो-के-उदाहरण", "कीमतें", "जन्मदिन-संदेश-के-विचार"],
  zh: ["六十岁生日视频礼物", "送给爸妈的生日视频", "临时准备的生日礼物", "送给同事的视频礼物", "退休纪念视频礼物", "结婚纪念日视频", "异地生日礼物", "视频示例", "价格", "生日祝福语灵感"],
  ru: ["видеоподарок-на-60-летие", "видео-на-день-рождения-маме-или-папе", "подарок-на-день-рождения-в-последний-момент", "видеоподарок-коллеге", "видеоподарок-на-пенсию", "видео-на-годовщину-свадьбы", "подарок-на-день-рождения-на-расстоянии", "примеры-видео", "цены", "идеи-поздравлений-с-днем-рождения"],
} as const satisfies Record<AppLocale, LocalizedSlugs>;

export function getFusionGuideSlug(locale: AppLocale, guide: FusionGuideSlug): string {
  return guideSlugsByLocale[locale][fusionGuideSlugs.indexOf(guide)];
}

export function getFusionGuidePath(locale: AppLocale, guide: FusionGuideSlug): string {
  return "/" + encodeURIComponent(getFusionGuideSlug(locale, guide));
}

export function getFusionGuideId(locale: AppLocale, slug: string): FusionGuideSlug | undefined {
  try {
    const decoded = decodeURIComponent(slug);
    const index = (guideSlugsByLocale[locale] as readonly string[]).indexOf(decoded);
    return fusionGuideSlugs[index];
  } catch {
    return undefined;
  }
}
