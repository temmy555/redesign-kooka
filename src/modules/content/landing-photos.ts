import { LANDING_HERO_IMAGE } from "./landing-hero";

const warmPhotos = "/images/kooka-assets/warm";

export const LANDING_EXPERIENCE_IMAGES = [
  `${warmPhotos}/inner-garden.webp`,
  `${warmPhotos}/piano-lounge.webp`,
  `${warmPhotos}/mezzanine-room.webp`,
] as const;

export const LANDING_GALLERY_IMAGES = [
  `${warmPhotos}/garden-bedroom.webp`,
  `${warmPhotos}/loft-room.webp`,
  `${warmPhotos}/bathroom-detail.webp`,
] as const;

export const LANDING_DINING_IMAGE = `${warmPhotos}/kooka-kitchen.webp`;

const edits: Record<string, string> = {
  "/images/kooka-assets/ark-05044.jpg": LANDING_HERO_IMAGE,
  "/images/kooka-assets/ark-05100.jpg": LANDING_EXPERIENCE_IMAGES[0],
  "/images/kooka-assets/ark-05070.jpg": LANDING_EXPERIENCE_IMAGES[1],
  "/images/kooka-assets/img-4444.jpg": LANDING_EXPERIENCE_IMAGES[2],
  "/images/kooka-assets/ark-05090.jpg": LANDING_GALLERY_IMAGES[0],
  "/images/kooka-assets/ark-05120.jpg": LANDING_GALLERY_IMAGES[1],
  "/images/kooka-assets/img-4465.jpg": LANDING_GALLERY_IMAGES[2],
  "/images/agoda-kooka/dining-food-beverages.jpg": LANDING_DINING_IMAGE,
};
const editedPhotos = new Set(Object.values(edits));

/** Room photos used when a room type has no photo in Pengaturan yet. */
export const LANDING_ROOM_FALLBACK_IMAGES = [
  "/images/kooka-assets/ark-05044.jpg",
  "/images/kooka-assets/ark-05050.jpg",
  "/images/kooka-assets/ark-05060.jpg",
  "/images/kooka-assets/ark-05070.jpg",
  "/images/kooka-assets/ark-05080.jpg",
];

export function landingPhoto(src: string) {
  const url = edits[src] ?? src;
  return {
    src: url,
    className: editedPhotos.has(url) ? undefined : "landing-photo-grade",
  };
}

const authenticImageReplacements: Record<string, string> = {
  "/images/kooka-hero.jpeg": "/images/kooka-assets/ark-05080.jpg",
  "/images/tropical-courtyard.jpg": "/images/kooka-assets/ark-05070.jpg",
  "/images/gallery-room.jpg": "/images/kooka-assets/ark-05100.jpg",
};

export function authenticImage(value: string) {
  return authenticImageReplacements[value] ?? value;
}
