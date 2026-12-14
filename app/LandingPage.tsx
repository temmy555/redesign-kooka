"use client";

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";

import type {
  LandingRoomType,
  LandingSection,
  PublicDisplayCurrency,
  PublicLandingData,
  PublicLocale,
  PublicMenuData,
} from "../src/modules/content/contracts";
import {
  getLandingHeroImage,
  LANDING_HERO_IMAGE,
} from "../src/modules/content/landing-hero";
import {
  LANDING_DINING_IMAGE,
  LANDING_EXPERIENCE_IMAGES,
  LANDING_GALLERY_IMAGES,
  LANDING_ROOM_FALLBACK_IMAGES,
  authenticImage,
  landingPhoto,
} from "../src/modules/content/landing-photos";
import {
  nextPublicDate,
  publicDateFromToday,
  PublicDateField,
  PublicSelect,
} from "./PublicFormControls";
import KookaLogo from "./KookaLogo";
import PublicWhatsAppLink from "./PublicWhatsAppLink";
import RoomDetailModal from "./RoomDetailModal";

export { RoomDetailModal };

const WHATSAPP_MESSAGE: Record<PublicLocale, string> = {
  id: "Halo KOOKA Residence, saya ingin bertanya soal ketersediaan kamar",
  en: "Hello KOOKA Residence, I'd like to ask about room availability",
};

const EVENT_WHATSAPP_MESSAGE: Record<PublicLocale, string> = {
  id: "Halo KOOKA Residence, saya ingin bertanya tentang permintaan khusus atau acara privat.\nTanggal rencana: …\nJenis acara atau permintaan: …\nJumlah tamu: …",
  en: "Hello KOOKA Residence, I'd like to ask about a special request or private event.\nProposed date: …\nEvent or request: …\nNumber of guests: …",
};

const roomImageFallbacks = LANDING_ROOM_FALLBACK_IMAGES;

export function landingValue(
  section: LandingSection | undefined,
  key: string,
  fallback = "",
) {
  const candidate = section?.content[key];
  return typeof candidate === "string" ? candidate : fallback;
}

export function landingRecords(
  section: LandingSection | undefined,
  key: string,
) {
  const candidate = section?.content[key];
  return Array.isArray(candidate)
    ? candidate.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === "object" && !Array.isArray(item),
      )
    : [];
}

export function landingStrings(
  section: LandingSection | undefined,
  key: string,
) {
  const candidate = section?.content[key];
  return Array.isArray(candidate)
    ? candidate.filter((item): item is string => typeof item === "string")
    : [];
}

const guestCopyReplacements: Record<string, string> = {
  "Reservasi langsung · Pembayaran resmi dalam IDR":
    "Pesan langsung untuk pengalaman menginap yang lebih personal",
  "Direct reservation · Official payment in IDR":
    "Book direct for a more personal stay",
  "Bantuan personal dari Front Office":
    "Layanan personal sejak sebelum kedatangan",
  "Personal Front Office assistance": "Personal care from before you arrive",
  "Pilih tipe kamar yang sesuai. Nomor kamar ditentukan Front Office berdasarkan ketersediaan dan kesiapan kamar.":
    "Pilih ruang yang paling sesuai untuk masa tinggal dan kenyamanan Anda.",
  "Choose the right room type. Physical room numbers are assigned by Front Office according to availability and readiness.":
    "Choose the space that best suits your stay and comfort.",
  "Bantuan Front Office yang personal":
    "Layanan hangat dan personal selama menginap",
  "Personal assistance from Front Office":
    "Warm, personal care throughout your stay",
  "Setelah booking, Anda menerima kode booking dan instruksi transfer resmi dalam IDR. Bukti transfer beserta kode booking dikirim melalui WhatsApp untuk diverifikasi Front Office.":
    "Setelah reservasi dibuat, Anda akan menerima kode booking dan petunjuk pembayaran. Kirimkan bukti transfer melalui WhatsApp agar reservasi dapat kami konfirmasi.",
  "After booking, you receive a booking code and official IDR transfer instructions. Send your transfer receipt and booking code through WhatsApp for Front Office verification.":
    "Once your reservation is made, you will receive a booking code and payment instructions. Send your transfer receipt through WhatsApp so we can confirm your stay.",
  "Tidak. Seluruh tarif kamar bersifat room-only dan makanan dapat dipesan terpisah.":
    "Sarapan tidak termasuk dalam harga kamar. Pilihan makanan dan minuman dapat dipesan secara terpisah selama Anda menginap.",
  "No. All room rates are room-only, and food can be ordered separately.":
    "Breakfast is not included in the room rate. Food and drinks can be ordered separately during your stay.",
  "Waktu default check-in pukul 14.00 dan checkout pukul 12.00. Permintaan lebih awal atau lebih lambat memerlukan konfirmasi Front Office dan bergantung pada kesiapan kamar.":
    "Jadwal standar check-in pukul 14.00 dan checkout pukul 12.00. Waktu kedatangan lebih awal atau lebih malam dapat dibicarakan langsung dengan Front Office dan menyesuaikan kesiapan kamar.",
  "Default check-in is 14:00 and checkout is 12:00. Earlier or later requests require Front Office confirmation and depend on room readiness.":
    "Standard check-in is at 14:00 and checkout is at 12:00. Earlier or late-night arrivals can be arranged directly with Front Office, subject to room readiness.",
  "Tamu memilih tipe kamar. Nomor kamar fisik dialokasikan Front Office sesuai ketersediaan dan kesiapan kamar.":
    "Anda memilih tipe kamar saat reservasi. Nomor kamar akan kami siapkan berdasarkan ketersediaan pada hari kedatangan.",
  "Guests choose a room type. Front Office assigns the physical room number according to availability and readiness.":
    "You choose a room type when booking. We will prepare the room number based on availability on your arrival day.",
};

const indonesianGuestLabels: Record<string, string> = {
  "The KOOKA feeling": "Suasana Kooka",
  "A quiet corner of the city": "Sudut tenang di tengah kota",
  "A slower, softer way to stay in Surabaya.":
    "Nikmati Surabaya dengan ritme yang lebih pelan.",
  "Your quiet stay in Surabaya": "Rehat tenang di Surabaya",
};

export function guestFacingText(value: string, locale?: PublicLocale) {
  if (value === "Direct booking") {
    return locale === "id" ? "Reservasi langsung" : "Direct reservation";
  }
  return (
    (locale === "id" ? indonesianGuestLabels[value.trim()] : undefined) ??
    guestCopyReplacements[value] ??
    value
  );
}

function publicAddress(address: string | null | undefined) {
  if (
    !address ||
    /(sintetis|synthetic|pengujian|testing|test data|placeholder)/i.test(
      address,
    )
  ) {
    return "Surabaya, Indonesia";
  }
  return address;
}

function EditorialHeading({
  text,
  accent,
  fallbackWords = 2,
}: {
  text: string;
  accent?: string;
  fallbackWords?: number;
}) {
  const words = text.trim().split(/\s+/);
  const chosenAccent =
    accent?.trim() ||
    words.slice(Math.max(0, words.length - fallbackWords)).join(" ");
  const start = text
    .toLocaleLowerCase()
    .lastIndexOf(chosenAccent.toLocaleLowerCase());
  if (start < 0) return text;
  return (
    <>
      {text.slice(0, start)}
      <em>{text.slice(start)}</em>
    </>
  );
}

const defaultRoomDescription: Record<PublicLocale, string> = {
  id: "Ruang personal yang tenang untuk beristirahat nyaman selama berada di Surabaya.",
  en: "A calm, personal space for a comfortable and restful stay in Surabaya.",
};

const roomHighlights: Record<string, Record<PublicLocale, string>> = {
  "garden suite room": {
    id: "Pilihan untuk berdua, dengan ruang untuk bersantai setelah seharian di kota.",
    en: "A room for two, with space to wind down after a day in the city.",
  },
  "large mezzanine": {
    id: "Tata ruang bertingkat yang lebih lega untuk keluarga atau rombongan kecil.",
    en: "A roomier split-level layout for families or small groups.",
  },
  mezzanine: {
    id: "Kamar bertingkat yang ringkas, cocok untuk singgah sebentar di Surabaya.",
    en: "A compact split-level room for a short stay in Surabaya.",
  },
  "mezzanine suite": {
    id: "Suite bertingkat untuk keluarga atau teman yang ingin menginap di satu kamar.",
    en: "A split-level suite for families or friends who want to share one room.",
  },
  "two bedroom (connecting room)": {
    id: "Dua kamar yang terhubung untuk keluarga yang ingin tetap berdekatan dengan ruang tidur terpisah.",
    en: "Two connecting rooms for families who want to stay close with separate sleeping spaces.",
  },
};

function landingRoomDescription(room: LandingRoomType, locale: PublicLocale) {
  const description = room.description?.trim();
  if (
    description &&
    description !== defaultRoomDescription.id &&
    description !== defaultRoomDescription.en
  ) {
    return description;
  }
  const name = room.name.trim().toLowerCase();
  return roomHighlights[name]?.[locale] ?? defaultRoomDescription[locale];
}

export function formatMenuPrice(
  amountIdr: number,
  currency: PublicDisplayCurrency,
  rates: PublicMenuData["displayRates"],
  locale: PublicLocale,
) {
  const formatterLocale = locale === "id" ? "id-ID" : "en-US";
  if (currency === "IDR") {
    return new Intl.NumberFormat(formatterLocale, {
      style: "currency",
      currency: "IDR",
      maximumFractionDigits: 0,
    }).format(amountIdr);
  }
  const rate = rates[currency];
  if (!rate) return null;
  return `≈ ${new Intl.NumberFormat(formatterLocale, {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(amountIdr * rate)}`;
}

const MENU_PREVIEW_LIMIT = 6;

type MenuPriceFormatter = (amountIdr: number) => string;

function MenuItemRow({
  item,
  locale,
  price,
  preview = false,
}: {
  item: PublicMenuData["categories"][number]["items"][number];
  locale: PublicLocale;
  price: MenuPriceFormatter;
  preview?: boolean;
}) {
  return (
    <div
      className={`menu-list-item${item.available ? "" : " menu-item-unavailable"}`}
    >
      <div className="menu-item-copy">
        <strong>{item.name}</strong>
        {item.description ? (
          <small className={preview ? "menu-preview-description" : undefined}>
            {item.description}
          </small>
        ) : null}
        {!item.available ? (
          <small className="menu-unavailable">
            {locale === "id" ? "Sedang tidak tersedia" : "Currently unavailable"}
          </small>
        ) : null}
      </div>
      <i aria-hidden="true" />
      <span>{price(item.estimatedTotalIdr)}</span>
    </div>
  );
}

export function FullMenuModal({
  categories,
  initialCategoryId,
  locale,
  onClose,
  price,
}: {
  categories: PublicMenuData["categories"];
  initialCategoryId: string;
  locale: PublicLocale;
  onClose: () => void;
  price: MenuPriceFormatter;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    document
      .getElementById(`full-menu-${initialCategoryId}`)
      ?.scrollIntoView({ block: "start" });
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [initialCategoryId, onClose]);

  return (
    <div className="room-modal-shell">
      <button
        aria-label={locale === "id" ? "Tutup menu lengkap" : "Close full menu"}
        className="room-modal-backdrop"
        onClick={onClose}
        type="button"
      />
      <section
        aria-labelledby="full-menu-title"
        aria-modal="true"
        className="menu-modal"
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
        <header className="menu-modal-header">
          <p className="eyebrow">
            {locale === "id" ? "Dari dapur KOOKA" : "From the KOOKA kitchen"}
          </p>
          <h2 id="full-menu-title">
            {locale === "id" ? "Menu lengkap" : "Full menu"}
          </h2>
          <nav
            aria-label={locale === "id" ? "Kategori menu" : "Menu categories"}
            className="menu-modal-jump"
          >
            {categories.map((category) => (
              <button
                key={category.id}
                onClick={() =>
                  document
                    .getElementById(`full-menu-${category.id}`)
                    ?.scrollIntoView({ behavior: "smooth", block: "start" })
                }
                type="button"
              >
                {category.name}
              </button>
            ))}
          </nav>
        </header>
        <div className="menu-modal-body">
          {categories.map((category) => (
            <section
              aria-labelledby={`full-menu-${category.id}-title`}
              className="menu-modal-category"
              id={`full-menu-${category.id}`}
              key={category.id}
            >
              <h3 id={`full-menu-${category.id}-title`}>{category.name}</h3>
              {category.items.map((item) => (
                <MenuItemRow
                  item={item}
                  key={item.id}
                  locale={locale}
                  price={price}
                />
              ))}
            </section>
          ))}
        </div>
      </section>
    </div>
  );
}

function BookingSearch({
  locale,
  currency,
}: {
  locale: PublicLocale;
  currency: PublicDisplayCurrency;
}) {
  const [checkIn, setCheckIn] = useState(() => publicDateFromToday(0));
  const [checkout, setCheckout] = useState(() => publicDateFromToday(1));
  const [adults, setAdults] = useState("2");
  const [rooms, setRooms] = useState("1");

  return (
    <form className="availability" id="availability" action="/booking">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="currency" value={currency} />
      <input type="hidden" name="children" value="0" />
      <input type="hidden" name="infants" value="0" />
      <label>
        <span>Check-in</span>
        <PublicDateField
          ariaLabel="Check-in"
          locale={locale}
          name="checkInDate"
          min={publicDateFromToday(0)}
          value={checkIn}
          onChange={(next) => {
            setCheckIn(next);
            if (checkout <= next) setCheckout(nextPublicDate(next));
          }}
        />
      </label>
      <label>
        <span>Check-out</span>
        <PublicDateField
          ariaLabel="Check-out"
          locale={locale}
          name="checkoutDate"
          min={nextPublicDate(checkIn)}
          value={checkout}
          onChange={setCheckout}
        />
      </label>
      <label>
        <span>{locale === "id" ? "Tamu" : "Guests"}</span>
        <PublicSelect
          ariaLabel={
            locale === "id" ? "Jumlah tamu dewasa" : "Number of adults"
          }
          name="adults"
          onChange={setAdults}
          options={["1", "2", "3", "4", "5", "6"].map((value) => ({
            value,
            label: value,
          }))}
          value={adults}
        />
      </label>
      <label>
        <span>{locale === "id" ? "Kamar" : "Rooms"}</span>
        <PublicSelect
          ariaLabel={locale === "id" ? "Jumlah kamar" : "Number of rooms"}
          name="rooms"
          onChange={setRooms}
          options={["1", "2", "3", "4"].map((value) => ({
            value,
            label: value,
          }))}
          value={rooms}
        />
      </label>
      <button type="submit">
        {locale === "id" ? "Cari kamar" : "Find rooms"} <b>→</b>
      </button>
    </form>
  );
}

export default function LandingPage({
  initialData,
}: {
  initialData: PublicLandingData;
}) {
  const [data, setData] = useState(initialData);
  const [locale, setLocale] = useState<PublicLocale>(initialData.locale);
  const [currency, setCurrency] = useState<PublicDisplayCurrency>("IDR");
  const [menuOpen, setMenuOpen] = useState(false);
  const [selectedRoom, setSelectedRoom] = useState<LandingRoomType | null>(
    null,
  );
  const closeRoom = useCallback(() => setSelectedRoom(null), []);
  const [menuTab, setMenuTab] = useState("");
  const [fullMenuOpen, setFullMenuOpen] = useState(false);
  const closeFullMenu = useCallback(() => setFullMenuOpen(false), []);
  const heroVideoRef = useRef<HTMLVideoElement>(null);
  const [heroVideoMuted, setHeroVideoMuted] = useState(true);
  const [heroVideoPlaying, setHeroVideoPlaying] = useState(true);
  const [bookingFormVisible, setBookingFormVisible] = useState(false);

  useEffect(() => {
    const form = document.getElementById("availability");
    if (!form || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(
      ([entry]) => setBookingFormVisible(entry.intersectionRatio >= 0.4),
      { rootMargin: "-72px 0px -80px 0px", threshold: 0.4 },
    );
    observer.observe(form);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const isLocaleExplicit = window.localStorage.getItem(
      "kooka-language-explicit",
    );
    const savedLocale =
      isLocaleExplicit === "1"
        ? window.localStorage.getItem("kooka-language")
        : null;
    const savedCurrency = window.localStorage.getItem("kooka-currency");
    queueMicrotask(() => {
      if (savedLocale === "id" || savedLocale === "en") setLocale(savedLocale);
      if (
        savedCurrency === "IDR" ||
        savedCurrency === "USD" ||
        savedCurrency === "AUD"
      ) {
        setCurrency(savedCurrency);
      }
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    window.localStorage.setItem("kooka-language", locale);
    if (locale === data.locale) return;
    const controller = new AbortController();
    fetch(`/api/content/landing?locale=${locale}`, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load translation");
        return (await response.json()) as PublicLandingData;
      })
      .then(setData)
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          setLocale(data.locale);
        }
      });
    return () => controller.abort();
  }, [data.locale, locale]);

  useEffect(() => {
    window.localStorage.setItem("kooka-currency", currency);
  }, [currency]);

  const byKey = useMemo(
    () => new Map(data.sections.map((section) => [section.key, section])),
    [data.sections],
  );
  const hero = byKey.get("hero");
  const trust = byKey.get("trust");
  const roomsSection = byKey.get("rooms");
  const experience = byKey.get("experience");
  const gallery = byKey.get("gallery");
  const location = byKey.get("location");
  const faq = byKey.get("faq");
  const cta = byKey.get("cta");
  const publicRooms = data.rooms;
  const menuCategories = useMemo(
    () =>
      (data.menu?.categories ?? []).filter((category) => category.items.length),
    [data.menu?.categories],
  );
  const activeMenuCategory =
    menuCategories.find((category) => category.id === menuTab) ??
    menuCategories[0];
  // Ringkasan di landing: item yang tersedia lebih dulu, maksimal 6 per tab.
  const menuPreviewItems = [
    ...(activeMenuCategory?.items.filter((item) => item.available) ?? []),
    ...(activeMenuCategory?.items.filter((item) => !item.available) ?? []),
  ].slice(0, MENU_PREVIEW_LIMIT);
  const menuItemCount = menuCategories.reduce(
    (total, category) => total + category.items.length,
    0,
  );
  const showFullMenu = menuCategories.some(
    (category) =>
      category.items.length > MENU_PREVIEW_LIMIT ||
      category.items.some((item) => item.description),
  );
  const menuPrice = (amountIdr: number) =>
    formatMenuPrice(amountIdr, currency, data.menu?.displayRates ?? {}, locale) ??
    formatMenuPrice(amountIdr, "IDR", {}, locale) ??
    "";
  const heroPhoto = getLandingHeroImage(hero, locale);
  const heroImage = landingPhoto(authenticImage(heroPhoto.src));
  const heroVideo = data.heroVideo?.url ?? "";
  const heroVideoMimeType = data.heroVideo?.mimeType ?? "video/mp4";
  const experienceImages = landingStrings(experience, "images");
  const galleryImages = landingStrings(gallery, "images");
  const locationAddress = publicAddress(
    landingValue(
      location,
      "address",
      data.property.address ?? "Surabaya, Indonesia",
    ),
  );
  const locationMapUrl = `https://www.google.com/maps?q=${encodeURIComponent(
    `KOOKA Residence Surabaya, ${locationAddress}`,
  )}&output=embed`;

  function changeCurrency(next: PublicDisplayCurrency) {
    setCurrency(next);
  }

  function focusBookingSearch() {
    setMenuOpen(false);
    const form = document.getElementById("availability");
    if (!form) return;
    window.history.replaceState(null, "", "#availability");
    form.scrollIntoView({ behavior: "smooth", block: "center" });
    window.requestAnimationFrame(() => {
      form
        .querySelector<HTMLButtonElement>(".public-date-trigger")
        ?.focus({ preventScroll: true });
    });
  }

  function goToBookingSearch(event: ReactMouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    focusBookingSearch();
  }

  function toggleHeroVideoSound() {
    const video = heroVideoRef.current;
    if (!video) return;

    video.muted = !video.muted;
    setHeroVideoMuted(video.muted);
  }

  function toggleHeroVideoPlayback() {
    const video = heroVideoRef.current;
    if (!video) return;

    if (video.paused) {
      void video.play().catch(() => setHeroVideoPlaying(false));
      return;
    }

    video.pause();
  }

  return (
    <main className="landing-page" id="top">
      <header className="site-header">
        <a className="brand" href="#top" aria-label="KOOKA Residence home">
          <KookaLogo
            className="brand-logo"
            priority
            sizes="(max-width: 560px) 118px, 146px"
          />
        </a>
        <button
          className="menu-toggle"
          type="button"
          aria-expanded={menuOpen}
          aria-controls="site-navigation"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span />
          <span />
          <span className="sr-only">Menu</span>
        </button>
        <nav id="site-navigation" className={menuOpen ? "is-open" : ""}>
          <a href="#rooms" onClick={() => setMenuOpen(false)}>
            {locale === "id" ? "Kamar" : "Rooms"}
          </a>
          <a href="#experience" onClick={() => setMenuOpen(false)}>
            {locale === "id" ? "Pengalaman" : "Experience"}
          </a>
          {menuCategories.length ? (
            <a href="#menu" onClick={() => setMenuOpen(false)}>
              {locale === "id" ? "Menu" : "Menu"}
            </a>
          ) : null}
          <a href="#gallery" onClick={() => setMenuOpen(false)}>
            {locale === "id" ? "Galeri" : "Gallery"}
          </a>
          <a href="#location" onClick={() => setMenuOpen(false)}>
            {locale === "id" ? "Lokasi" : "Location"}
          </a>
          <a
            href={`/booking/lookup?locale=${locale}`}
            onClick={() => setMenuOpen(false)}
          >
            {locale === "id" ? "Lihat booking" : "View booking"}
          </a>
        </nav>
        <div className="header-actions">
          <div
            className="site-controls"
            aria-label="Language and currency preferences"
          >
            <PublicSelect
              ariaLabel="Language"
              onChange={(value) => {
                window.localStorage.setItem("kooka-language-explicit", "1");
                setLocale(value as PublicLocale);
              }}
              options={[
                { value: "id", label: "ID" },
                { value: "en", label: "EN" },
              ]}
              value={locale}
              variant="compact"
            />
            <i aria-hidden="true" />
            <PublicSelect
              ariaLabel="Currency"
              onChange={(value) =>
                changeCurrency(value as PublicDisplayCurrency)
              }
              options={[
                { value: "IDR", label: "IDR" },
                { value: "USD", label: "USD" },
                { value: "AUD", label: "AUD" },
              ]}
              value={currency}
              variant="compact"
            />
          </div>
          <a
            className="button button-small"
            href="#availability"
            onClick={goToBookingSearch}
          >
            {locale === "id" ? "Cek tanggal" : "Check dates"}
          </a>
        </div>
      </header>

      <section className="hero">
        <div className="hero-visual">
          {heroVideo ? (
            <video
              ref={heroVideoRef}
              className="hero-video"
              autoPlay
              muted
              loop
              playsInline
              poster={heroImage.src}
              onPause={() => setHeroVideoPlaying(false)}
              onPlay={() => setHeroVideoPlaying(true)}
              onVolumeChange={(event) =>
                setHeroVideoMuted(event.currentTarget.muted)
              }
            >
              <source src={heroVideo} type={heroVideoMimeType} />
            </video>
          ) : (
            <Image
              {...heroImage}
              alt={heroPhoto.alt}
              className={
                heroImage.src === LANDING_HERO_IMAGE
                  ? "landing-hero-courtyard"
                  : heroImage.className
              }
              fill
              priority
              sizes="(max-width: 900px) 100vw, 50vw"
            />
          )}
          {heroVideo ? (
            <div className="hero-media-footer">
              <div
                className="hero-video-controls"
                role="group"
                aria-label={
                  locale === "id" ? "Kontrol video hero" : "Hero video controls"
                }
              >
                <button
                  type="button"
                  onClick={toggleHeroVideoPlayback}
                  aria-label={
                    heroVideoPlaying
                      ? locale === "id"
                        ? "Jeda video"
                        : "Pause video"
                      : locale === "id"
                        ? "Putar video"
                        : "Play video"
                  }
                  title={
                    heroVideoPlaying
                      ? locale === "id"
                        ? "Jeda video"
                        : "Pause video"
                      : locale === "id"
                        ? "Putar video"
                        : "Play video"
                  }
                >
                  {heroVideoPlaying ? (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M8 6v12M16 6v12" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m9 6 9 6-9 6Z" />
                    </svg>
                  )}
                </button>
                <button
                  type="button"
                  onClick={toggleHeroVideoSound}
                  aria-label={
                    heroVideoMuted
                      ? locale === "id"
                        ? "Aktifkan suara"
                        : "Turn sound on"
                      : locale === "id"
                        ? "Matikan suara"
                        : "Mute video"
                  }
                  title={
                    heroVideoMuted
                      ? locale === "id"
                        ? "Aktifkan suara"
                        : "Turn sound on"
                      : locale === "id"
                        ? "Matikan suara"
                        : "Mute video"
                  }
                >
                  {heroVideoMuted ? (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M11 7 7.5 10H4v4h3.5l3.5 3Z" />
                      <path d="m16 9 5 5M21 9l-5 5" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M11 7 7.5 10H4v4h3.5l3.5 3Z" />
                      <path d="M15 9.5a4 4 0 0 1 0 5M17.5 7a7 7 0 0 1 0 10" />
                    </svg>
                  )}
                </button>
              </div>
            </div>
          ) : null}
        </div>
        <div className="hero-copy">
          <h1>
            <EditorialHeading
              text={landingValue(hero, "title")}
              accent={landingValue(hero, "titleAccent")}
              fallbackWords={3}
            />
          </h1>
          <p className="hero-intro">{landingValue(hero, "body")}</p>
          <div className="hero-links">
            <a className="text-link" href="#rooms">
              {locale === "id" ? "Jelajahi kamar" : "Explore rooms"} <b>↘</b>
            </a>
          </div>
        </div>
        <BookingSearch locale={locale} currency={currency} />
      </section>

      <section className="trust-strip" aria-label="KOOKA Residence highlights">
        {landingRecords(trust, "items").map((item) => (
          <p key={String(item.title)}>
            <strong>{guestFacingText(String(item.title ?? ""), locale)}</strong>
            <span>{guestFacingText(String(item.body ?? ""), locale)}</span>
          </p>
        ))}
      </section>

      <section className="rooms section" id="rooms">
        <div className="section-heading">
          <div>
            <p className="eyebrow">{landingValue(roomsSection, "eyebrow")}</p>
            <h2>
              <EditorialHeading
                text={landingValue(roomsSection, "title")}
                accent={landingValue(roomsSection, "titleAccent")}
              />
            </h2>
          </div>
          <p>{guestFacingText(landingValue(roomsSection, "body"), locale)}</p>
        </div>
        {publicRooms.length ? (
          <div className="room-grid">
            {publicRooms.map((room, index) => (
              <article className="room-card" key={room.id}>
                <button
                  aria-label={
                    locale === "id"
                      ? `Lihat detail ${room.name}`
                      : `View details for ${room.name}`
                  }
                  className="room-image"
                  onClick={() => setSelectedRoom(room)}
                  type="button"
                >
                  <Image
                    {...landingPhoto(
                      authenticImage(
                        room.media[0]?.url ??
                          roomImageFallbacks[
                            index % roomImageFallbacks.length
                          ]!,
                      ),
                    )}
                    alt={
                      room.media[0]?.alt ??
                      `${room.name}, KOOKA Residence Surabaya`
                    }
                    fill
                    sizes="(max-width: 720px) 100vw, (max-width: 1100px) 50vw, 33vw"
                  />
                  <span className="image-note">{room.name}</span>
                </button>
                <div className="room-body">
                  <h3>{room.name}</h3>
                  <p>{landingRoomDescription(room, locale)}</p>
                  <div className="room-footer">
                    <span>
                      {locale === "id"
                        ? `Hingga ${room.maximumTotalGuests} tamu`
                        : `Up to ${room.maximumTotalGuests} guests`}
                      <small>
                        {room.amenities
                          .slice(0, 3)
                          .map((amenity) => amenity.name)
                          .join(", ") ||
                          (room.extraBedAllowed
                            ? locale === "id"
                              ? `Extra bed tersedia hingga ${room.maximumExtraBeds}`
                              : `Up to ${room.maximumExtraBeds} extra bed available`
                            : locale === "id"
                              ? "Tanpa extra bed"
                              : "No extra bed")}
                      </small>
                    </span>
                    <button
                      className="room-detail-link"
                      onClick={() => setSelectedRoom(room)}
                      type="button"
                    >
                      {locale === "id" ? "Lihat detail" : "View details"}
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="room-search-prompt">
            <p>
              {locale === "id"
                ? "Pilihan kamar dan kapasitas ditampilkan sesuai tanggal menginap Anda."
                : "Room choices and capacity are shown for your selected stay dates."}
            </p>
            <a
              className="button"
              href="#availability"
              onClick={goToBookingSearch}
            >
              {locale === "id" ? "Cari kamar tersedia" : "Find available rooms"}
            </a>
          </div>
        )}
      </section>

      {fullMenuOpen && menuCategories.length ? (
        <FullMenuModal
          categories={menuCategories}
          initialCategoryId={activeMenuCategory?.id ?? ""}
          locale={locale}
          onClose={closeFullMenu}
          price={menuPrice}
        />
      ) : null}
      {selectedRoom ? (
        <RoomDetailModal
          fallbackImage={
            roomImageFallbacks[
              Math.max(
                0,
                publicRooms.findIndex((room) => room.id === selectedRoom.id),
              ) % roomImageFallbacks.length
            ]!
          }
          locale={locale}
          onCheckAvailability={() => {
            setSelectedRoom(null);
            window.requestAnimationFrame(focusBookingSearch);
          }}
          onClose={closeRoom}
          room={selectedRoom}
        />
      ) : null}

      <section className="experience" id="experience">
        <div className="experience-copy">
          <p className="eyebrow light">
            {guestFacingText(landingValue(experience, "eyebrow"), locale)}
          </p>
          <h2>
            <EditorialHeading
              text={landingValue(experience, "title")}
              accent={landingValue(experience, "titleAccent")}
            />
          </h2>
          <p>{landingValue(experience, "body")}</p>
          <ul>
            {landingStrings(experience, "points").map((point) => (
              <li key={point}>{guestFacingText(point, locale)}</li>
            ))}
          </ul>
        </div>
        <div className="experience-gallery">
          {LANDING_EXPERIENCE_IMAGES.map((fallback, index) => (
            <div
              className={index === 0 ? "gallery-main" : "gallery-small"}
              key={experienceImages[index] ?? index}
            >
              <Image
                {...landingPhoto(
                  authenticImage(
                    experience?.media?.[index]?.url ||
                      experienceImages[index] ||
                      fallback,
                  ),
                )}
                alt={
                  experience?.media?.[index]?.alt ||
                  "KOOKA Residence atmosphere"
                }
                fill
                sizes="(max-width: 900px) 100vw, 35vw"
              />
              <span className="gallery-label">
                {experience?.media?.[index]?.caption ||
                  (locale === "id"
                    ? ["Halaman", "Ruang piano", "Kamar mezzanine"][index]
                    : ["Courtyard", "Piano lounge", "Mezzanine room"][index])}
              </span>
            </div>
          ))}
        </div>
      </section>

      {menuCategories.length ? (
        <section className="menu-section section" id="menu">
          <div className="menu-visual">
            <Image
              src={LANDING_DINING_IMAGE}
              alt={
                locale === "id"
                  ? "Hidangan dari dapur KOOKA Residence"
                  : "A dish from the KOOKA Residence kitchen"
              }
              fill
              sizes="(max-width: 900px) 100vw, 50vw"
            />
            <p>
              {locale === "id"
                ? "Makanan & minuman di KOOKA Residence"
                : "Food & drinks at KOOKA Residence"}
            </p>
          </div>
          <div className="menu-copy">
            <p className="eyebrow">
              {locale === "id" ? "Dari dapur KOOKA" : "From the KOOKA kitchen"}
            </p>
            <h2>
              {locale === "id" ? (
                <>
                  Hidangan segar untuk <em>masa tinggal Anda.</em>
                </>
              ) : (
                <>
                  Fresh dishes for <em>your stay.</em>
                </>
              )}
            </h2>
            <p className="menu-intro">
              {locale === "id"
                ? "Nikmati pilihan makanan dan minuman yang dapat dipesan dengan mudah selama Anda menginap."
                : "Enjoy a selection of food and drinks, available to order throughout your stay."}
            </p>
            <div
              aria-label={locale === "id" ? "Kategori menu" : "Menu categories"}
              className="menu-tabs"
              role="tablist"
            >
              {menuCategories.map((category) => {
                const selected = category.id === activeMenuCategory?.id;
                return (
                  <button
                    aria-controls="menu-tab-panel"
                    aria-selected={selected}
                    id={`menu-tab-${category.id}`}
                    key={category.id}
                    onClick={() => setMenuTab(category.id)}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft")
                        return;
                      event.preventDefault();
                      const index = menuCategories.indexOf(category);
                      const next =
                        menuCategories[
                          (index +
                            (event.key === "ArrowRight" ? 1 : -1) +
                            menuCategories.length) %
                            menuCategories.length
                        ];
                      if (!next) return;
                      setMenuTab(next.id);
                      document.getElementById(`menu-tab-${next.id}`)?.focus();
                    }}
                    role="tab"
                    tabIndex={selected ? 0 : -1}
                    type="button"
                  >
                    {category.name}
                    <span>{category.items.length}</span>
                  </button>
                );
              })}
            </div>
            <div
              aria-labelledby={
                activeMenuCategory ? `menu-tab-${activeMenuCategory.id}` : undefined
              }
              className="menu-list"
              id="menu-tab-panel"
              role="tabpanel"
            >
              {menuPreviewItems.map((item) => (
                <MenuItemRow
                  item={item}
                  key={item.id}
                  locale={locale}
                  price={menuPrice}
                  preview
                />
              ))}
            </div>
            {showFullMenu ? (
              <button
                className="menu-more"
                onClick={() => setFullMenuOpen(true)}
                type="button"
              >
                {locale === "id"
                  ? `Lihat menu lengkap (${menuItemCount} item)`
                  : `See full menu (${menuItemCount} items)`}
                <span aria-hidden="true">→</span>
              </button>
            ) : null}
            <p className="menu-currency-note">
              {currency === "IDR"
                ? locale === "id"
                  ? "Harga ditampilkan dalam rupiah. Pajak dan layanan, bila berlaku, tercantum pada tagihan."
                  : "Prices are shown in rupiah. Applicable tax and service charges will appear on your bill."
                : locale === "id"
                  ? `Nilai ${currency} ditampilkan sebagai referensi. Pembayaran dilakukan dalam rupiah.`
                  : `${currency} values are shown for reference. Payment is made in Indonesian rupiah.`}
            </p>
          </div>
        </section>
      ) : null}

      <section className="gallery-section section" id="gallery">
        <div className="section-heading compact">
          <div>
            <p className="eyebrow">
              {guestFacingText(landingValue(gallery, "eyebrow"), locale)}
            </p>
            <h2>
              <EditorialHeading
                text={landingValue(gallery, "title")}
                accent={landingValue(gallery, "titleAccent")}
                fallbackWords={3}
              />
            </h2>
          </div>
          <div className="gallery-section-actions">
            <a className="gallery-view-all" href={`/gallery?locale=${locale}`}>
              {locale === "id" ? "Lihat semua galeri" : "Explore the gallery"}
              <span aria-hidden="true">↗</span>
            </a>
          </div>
        </div>
        <div className="editorial-grid">
          {LANDING_GALLERY_IMAGES.map((fallback, index) => (
            <div className={`editorial-photo photo-${index + 1}`} key={index}>
              <Image
                {...landingPhoto(
                  authenticImage(
                    gallery?.media?.[index]?.url ||
                      galleryImages[index] ||
                      fallback,
                  ),
                )}
                alt={
                  gallery?.media?.[index]?.alt || "A moment at KOOKA Residence"
                }
                fill
                sizes="(max-width: 760px) 100vw, 50vw"
              />
              <span className="editorial-label">
                {gallery?.media?.[index]?.caption ||
                  (locale === "id"
                    ? ["Kamar", "Kamar loft", "Kamar mandi"][index]
                    : ["Room", "Loft room", "Bathroom"][index])}
              </span>
            </div>
          ))}
          <blockquote>
            {guestFacingText(landingValue(gallery, "quote"), locale)}
            <cite>KOOKA Residence Surabaya</cite>
          </blockquote>
        </div>
      </section>

      <section className="location" id="location">
        <div className="location-map">
          <iframe
            title="KOOKA Residence Surabaya on Google Maps"
            src={locationMapUrl}
            loading="lazy"
            allowFullScreen
            referrerPolicy="no-referrer-when-downgrade"
          />
          <div className="location-address">
            <span>KOOKA Residence</span>
            <strong>{locationAddress}</strong>
          </div>
        </div>
        <div className="location-copy">
          <p className="eyebrow light">{landingValue(location, "eyebrow")}</p>
          <h2>
            <EditorialHeading
              text={landingValue(location, "title")}
              accent={landingValue(location, "titleAccent")}
            />
          </h2>
          <p>{landingValue(location, "body")}</p>
          <a
            className="button button-light"
            href={landingValue(location, "directionsUrl", "#location")}
            target="_blank"
            rel="noreferrer"
          >
            {locale === "id" ? "Buka petunjuk arah" : "Get directions"}
          </a>
        </div>
      </section>

      <section className="faq section" id="faq">
        <div>
          <p className="eyebrow">{landingValue(faq, "eyebrow")}</p>
          <h2>
            <EditorialHeading
              text={landingValue(faq, "title")}
              accent={landingValue(faq, "titleAccent")}
              fallbackWords={1}
            />
          </h2>
        </div>
        <div className="faq-list">
          {landingRecords(faq, "items").map((item, index) => (
            <details key={String(item.question)} open={index === 0}>
              <summary>
                {String(item.question ?? "")}
                <span aria-hidden="true">+</span>
              </summary>
              <p>{guestFacingText(String(item.answer ?? ""), locale)}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="final-cta">
        <p className="eyebrow light">
          {guestFacingText(landingValue(cta, "eyebrow"), locale)}
        </p>
        <h2>{landingValue(cta, "title")}</h2>
        <p>{landingValue(cta, "body")}</p>
        <a
          className="button button-light"
          href="#availability"
          onClick={goToBookingSearch}
        >
          {landingValue(
            cta,
            "label",
            locale === "id" ? "Cek ketersediaan" : "Check availability",
          )}{" "}
          →
        </a>
      </section>

      <footer>
        <a
          aria-label="KOOKA Residence home"
          className="brand footer-brand"
          href="#top"
        >
          <KookaLogo
            className="brand-logo"
            sizes="(max-width: 560px) 118px, 146px"
          />
        </a>
        <div>
          <strong>{locale === "id" ? "Jelajahi" : "Explore"}</strong>
          <a href="#rooms">{locale === "id" ? "Kamar" : "Rooms"}</a>
          <a href={`/gallery?locale=${locale}`}>
            {locale === "id" ? "Galeri" : "Gallery"}
          </a>
          <a href="#location">{locale === "id" ? "Lokasi" : "Location"}</a>
        </div>
        <div>
          <strong>{locale === "id" ? "Bantuan" : "Help"}</strong>
          <a href="#faq">FAQ</a>
          <a href="#availability" onClick={goToBookingSearch}>
            Booking
          </a>
          <a href={`/booking/lookup?locale=${locale}`}>
            {locale === "id" ? "Lihat booking" : "View booking"}
          </a>
        </div>
        <div>
          <strong>{locale === "id" ? "Temukan kami" : "Find us"}</strong>
          <span>{publicAddress(data.property.address)}</span>
        </div>
        <p className="footer-bottom">
          © 2026 KOOKA Residence Surabaya.
        </p>
      </footer>

      <a
        className="mobile-booking"
        hidden={bookingFormVisible}
        href="#availability"
        onClick={goToBookingSearch}
      >
        <span>
          {locale === "id" ? "Cek tanggal dan kamar" : "Check dates and rooms"}
        </span>
        <strong>→</strong>
      </a>

      <div className="whatsapp-dock">
        <PublicWhatsAppLink
          className="whatsapp-event-link"
          icon={false}
          message={EVENT_WHATSAPP_MESSAGE[locale]}
        >
          <strong>
            {locale === "id"
              ? "Acara Privat & Permintaan khusus"
              : "Private events & special requests"}
          </strong>
          <span className="whatsapp-event-caption">
            {locale === "id" ? "Tanya Lewat WhatsApp" : "Ask on WhatsApp"}
          </span>
        </PublicWhatsAppLink>
        <PublicWhatsAppLink
          className="whatsapp-float"
          label={
            locale === "id"
              ? "Tanya ketersediaan kamar lewat WhatsApp"
              : "Ask about room availability on WhatsApp"
          }
          message={WHATSAPP_MESSAGE[locale]}
        />
      </div>
    </main>
  );
}
