"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

import type { LandingRoomType, PublicLocale } from "../src/modules/content/contracts";
import { authenticImage, landingPhoto } from "../src/modules/content/landing-photos";

export default function RoomDetailModal({
  room,
  fallbackImage,
  locale,
  onClose,
  onCheckAvailability,
}: {
  room: LandingRoomType;
  fallbackImage: string;
  locale: PublicLocale;
  onClose: () => void;
  onCheckAvailability?: () => void;
}) {
  const [activeImage, setActiveImage] = useState(0);
  const closeButton = useRef<HTMLButtonElement>(null);
  const images = room.media.length
    ? room.media
    : [
        {
          id: `fallback-${room.id}`,
          url: fallbackImage,
          alt: `${room.name}, KOOKA Residence Surabaya`,
          caption: null,
          sortOrder: 0,
        },
      ];
  const currentImage = images[activeImage] ?? images[0]!;

  useEffect(() => {
    const trigger = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, [onClose, room.id]);

  const details = [
    {
      label: locale === "id" ? "Kapasitas" : "Capacity",
      value:
        locale === "id"
          ? `Maks. ${room.maximumTotalGuests} tamu`
          : `Max. ${room.maximumTotalGuests} guests`,
    },
    {
      label: locale === "id" ? "Tamu dewasa" : "Adults",
      value:
        locale === "id"
          ? `Maks. ${room.maximumAdults} dewasa`
          : `Max. ${room.maximumAdults} adults`,
    },
    {
      label: locale === "id" ? "Anak" : "Children",
      value:
        room.maximumChildren > 0
          ? locale === "id"
            ? `Maks. ${room.maximumChildren} anak`
            : `Max. ${room.maximumChildren} ${room.maximumChildren === 1 ? "child" : "children"}`
          : locale === "id"
            ? "Tidak tersedia untuk anak"
            : "Not suitable for children",
    },
    {
      label: locale === "id" ? "Tempat tidur" : "Bed",
      value:
        room.bedConfiguration ||
        (locale === "id"
          ? "Konfirmasi ke Front Office"
          : "Confirm with Front Office"),
    },
    {
      label: "Extra bed",
      value: room.extraBedAllowed
        ? locale === "id"
          ? `Tersedia hingga ${room.maximumExtraBeds}`
          : `Available up to ${room.maximumExtraBeds}`
        : locale === "id"
          ? "Tidak tersedia"
          : "Not available",
    },
  ];

  return (
    <div className="room-modal-shell">
      <button
        aria-label={
          locale === "id" ? "Tutup detail kamar" : "Close room details"
        }
        className="room-modal-backdrop"
        onClick={onClose}
        type="button"
      />
      <section
        aria-labelledby={`room-detail-title-${room.id}`}
        aria-modal="true"
        className="room-modal"
        role="dialog"
      >
        <button
          aria-label={locale === "id" ? "Tutup" : "Close"}
          className="room-modal-close"
          onClick={onClose}
          ref={closeButton}
          type="button"
        >
          <span aria-hidden="true">×</span>
        </button>
        <div className="room-modal-gallery">
          <div className="room-modal-hero">
            <Image
              alt={currentImage.alt}
              fill
              priority
              sizes="(max-width: 820px) 100vw, 58vw"
              {...landingPhoto(authenticImage(currentImage.url))}
            />
            {images.length > 1 ? (
              <span className="room-gallery-count">
                {activeImage + 1} / {images.length}
              </span>
            ) : null}
          </div>
          {images.length > 1 ? (
            <div
              aria-label={locale === "id" ? "Galeri kamar" : "Room gallery"}
              className="room-modal-thumbnails"
            >
              {images.map((image, index) => (
                <button
                  aria-label={
                    locale === "id"
                      ? `Lihat foto ${index + 1}`
                      : `View photo ${index + 1}`
                  }
                  aria-pressed={activeImage === index}
                  className={activeImage === index ? "is-active" : undefined}
                  key={image.id}
                  onClick={() => setActiveImage(index)}
                  type="button"
                >
                  <Image
                    alt=""
                    fill
                    sizes="92px"
                    {...landingPhoto(authenticImage(image.url))}
                  />
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="room-modal-content">
          <p className="eyebrow">
            {locale === "id" ? "Detail kamar" : "Room details"}
          </p>
          <h2 id={`room-detail-title-${room.id}`}>{room.name}</h2>
          <p className="room-modal-description">
            {room.description ||
              (locale === "id"
                ? "Ruang personal yang tenang untuk beristirahat nyaman selama berada di Surabaya."
                : "A calm, personal space for a comfortable and restful stay in Surabaya.")}
          </p>
          <dl className="room-detail-facts">
            {details.map((detail) => (
              <div key={detail.label}>
                <dt>{detail.label}</dt>
                <dd>{detail.value}</dd>
              </div>
            ))}
          </dl>
          <div className="room-amenities">
            <h3>{locale === "id" ? "Fasilitas kamar" : "Room amenities"}</h3>
            {room.amenities.length ? (
              <ul>
                {room.amenities.map((amenity) => (
                  <li key={amenity.code}>
                    <span aria-hidden="true">✓</span>
                    {amenity.name}
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {locale === "id"
                  ? "Detail fasilitas dapat dikonfirmasi kepada Front Office."
                  : "Amenity details can be confirmed with Front Office."}
              </p>
            )}
          </div>
          {onCheckAvailability ? (
            <button
              className="button room-modal-cta"
              onClick={onCheckAvailability}
              type="button"
            >
              {locale === "id" ? "Cek ketersediaan" : "Check availability"}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

