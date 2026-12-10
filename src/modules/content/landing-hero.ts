import type { LandingSection, PublicLocale } from "./contracts";

export const LANDING_HERO_IMAGE =
  "/images/kooka-assets/kooka-courtyard-golden-hour.webp";

export const LANDING_HERO_ALT: Record<PublicLocale, string> = {
  id: "Halaman hijau KOOKA Residence Surabaya dengan tempat duduk di bawah payung",
  en: "The garden courtyard at KOOKA Residence Surabaya with seating beneath a parasol",
};

const oldHeroImages = new Set([
  "/images/kooka-hero.jpeg",
  "/images/kooka-assets/ark-05080.jpg",
]);

export function getLandingHeroImage(
  section: LandingSection | undefined,
  locale: PublicLocale,
) {
  const media = section?.media?.[0];
  if (media?.url) {
    return { src: media.url, alt: media.alt || "KOOKA Residence Surabaya" };
  }

  const configured = section?.content.imageUrl;
  const src = typeof configured === "string" ? configured.trim() : "";
  if (!src || src === LANDING_HERO_IMAGE || oldHeroImages.has(src))
    return { src: LANDING_HERO_IMAGE, alt: LANDING_HERO_ALT[locale] };

  const alt = section?.content.imageAlt;
  return {
    src,
    alt:
      typeof alt === "string" && alt.trim()
        ? alt.trim()
        : "KOOKA Residence Surabaya",
  };
}
