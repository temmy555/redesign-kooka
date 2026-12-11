"use client";

import Image from "next/image";
import Link from "next/link";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react";

import {
  FileField,
  KookaSelect,
  MoneyInput,
  MultiFileField,
  ReasonDialog,
} from "./FormControls";
import type { StaffNoticeMessage } from "./StaffNotice";
import {
  activeVersion,
  dateLabel,
  human,
  idr,
  key,
  latestBy,
  messageFrom,
  percent,
  post,
  recordOf,
  rowsOf,
  type JsonRecord,
} from "./admin-workspace-data";
import { toJakartaDateString } from "../../../src/platform/clock";
import {
  fnbStockUnits,
  type FnbStockUnit,
} from "../../../src/modules/commerce/fnb-stock";
import styles from "../settings-workspace.module.css";

const contentSections = {
  landing: "Landing",
  rooms: "Foto kamar",
  library: "Pustaka media",
  menu: "Menu F&B",
  categories: "Kategori menu",
} as const;

const landingViews = {
  hero: "Video utama",
  experience: "Foto suasana",
  gallery: "Galeri landing",
  versions: "Versi halaman",
} as const;

type ContentSection = keyof typeof contentSections;
type LandingView = keyof typeof landingViews;
type ContentEditor =
  | "hero"
  | "landingPhoto"
  | "roomPhoto"
  | "menuItem"
  | "category"
  | "menuEdit"
  | "stockManage";

type MenuStockItem = {
  itemId: string;
  stockTracked: boolean;
  stockQuantity: number;
  stockUnit: FnbStockUnit;
};

const statusLabels: Record<string, string> = {
  ACTIVE: "Aktif",
  ARCHIVED: "Diarsipkan",
  BLOCKED: "Diblokir",
  DRAFT: "Draf",
  IN_REVIEW: "Dalam pemeriksaan",
  PUBLISHED: "Terbit",
  RETIRED: "Dinonaktifkan",
  SCHEDULED: "Dijadwalkan",
};

function statusLabel(value: unknown) {
  const status = String(value ?? "");
  return statusLabels[status] ?? human(status);
}

function isPublishedPhoto(asset: JsonRecord) {
  return (
    asset.mediaType === "IMAGE" &&
    asset.status === "PUBLISHED" &&
    asset.scanStatus === "CLEAN"
  );
}

function isPropertyPhoto(asset: JsonRecord) {
  return isPublishedPhoto(asset) && Boolean(asset.authenticPropertyMedia);
}

function matchesSearch(query: string, ...values: unknown[]) {
  return values
    .join(" ")
    .toLocaleLowerCase("id-ID")
    .includes(query.trim().toLocaleLowerCase("id-ID"));
}

export default function ContentAdmin({
  commercial,
  content,
  media,
  menu,
  rooms,
  canEditContent,
  canPublishContent,
  canViewContent,
  canViewMenu,
  canManageMedia,
  canPublishMedia,
  canManageMenu,
  load,
  loading,
  setNotice,
}: {
  commercial: unknown;
  content: unknown;
  media: unknown;
  menu: unknown;
  rooms: unknown;
  canEditContent: boolean;
  canPublishContent: boolean;
  canViewContent: boolean;
  canViewMenu: boolean;
  canManageMedia: boolean;
  canPublishMedia: boolean;
  canManageMenu: boolean;
  load: () => Promise<void>;
  loading: boolean;
  setNotice: (notice: StaffNoticeMessage) => void;
}) {
  const pages = Array.isArray(content) ? (content as JsonRecord[]) : [];
  const assets = (Array.isArray(media) ? (media as JsonRecord[]) : []).filter(
    (asset) => String(asset.status) !== "ARCHIVED",
  );
  const roomData = recordOf(rooms);
  const activeRoomTypes = latestBy(
    rowsOf(roomData.roomTypes).filter(
      (room) => activeVersion(room) && room.status !== "ARCHIVED",
    ),
    "roomTypeId",
  );
  const menuRows = useMemo(
    () => (Array.isArray(menu) ? (menu as JsonRecord[]) : []),
    [menu],
  );
  const commercialData = recordOf(commercial);
  const activeFnbTaxes = latestBy(
    rowsOf(commercialData.taxes),
    "profileId",
  ).filter((tax) => activeVersion(tax) && String(tax.domain) === "FNB");
  const today = toJakartaDateString();
  const menuCatalog = useMemo(() => {
    const categories = new Map<
      string,
      {
        categoryId: string;
        categoryCode: string;
        categoryNameId: string;
        categoryNameEn: string;
        categoryStatus: string;
        categorySortOrder: number;
        items: Map<
          string,
          MenuStockItem & {
            itemCode: string;
            itemStatus: string;
            currentlyAvailable: boolean;
            itemSortOrder: number;
            versions: JsonRecord[];
            latestVersion?: JsonRecord;
            activatableVersionId?: string;
          }
        >;
      }
    >();

    for (const row of menuRows) {
      const categoryId = String(row.categoryId ?? "");
      if (!categoryId) continue;
      let category = categories.get(categoryId);
      if (!category) {
        category = {
          categoryId,
          categoryCode: String(row.categoryCode ?? ""),
          categoryNameId: String(row.categoryNameId ?? ""),
          categoryNameEn: String(row.categoryNameEn ?? ""),
          categoryStatus: String(row.categoryStatus ?? "DRAFT"),
          categorySortOrder: Number(row.categorySortOrder ?? 0),
          items: new Map(),
        };
        categories.set(categoryId, category);
      }

      const itemId = String(row.itemId ?? "");
      if (!itemId) continue;
      let item = category.items.get(itemId);
      if (!item) {
        const stockUnit =
          fnbStockUnits.find((unit) => unit === row.stockUnit) ?? "buah";
        item = {
          itemId,
          itemCode: String(row.itemCode ?? ""),
          itemStatus: String(row.itemStatus ?? "DRAFT"),
          currentlyAvailable: Boolean(row.currentlyAvailable),
          stockTracked: row.stockTracked === true,
          stockQuantity: Number(row.stockQuantity ?? 0),
          stockUnit,
          itemSortOrder: Number(row.itemSortOrder ?? 0),
          versions: [],
        };
        category.items.set(itemId, item);
      }
      if (row.versionId) item.versions.push(row);
    }

    const result = [];
    for (const category of categories.values()) {
      const items = [];
      for (const item of category.items.values()) {
        const versions = [...item.versions].sort(
          (left, right) =>
            Number(right.versionNumber ?? 0) - Number(left.versionNumber ?? 0),
        );
        const latestVersion = versions[0];
        const activatableVersion = versions.find((candidate) =>
          ["DRAFT", "SCHEDULED"].includes(
            String(candidate.lifecycleStatus ?? ""),
          ),
        );
        items.push({
          ...item,
          versions,
          latestVersion,
          activatableVersionId: String(activatableVersion?.versionId ?? ""),
        });
      }
      result.push({
        ...category,
        items: items.sort(
          (first, second) =>
            Number(first.itemSortOrder ?? 0) -
              Number(second.itemSortOrder ?? 0) ||
            String(first.itemCode).localeCompare(
              String(second.itemCode),
              "id-ID",
            ),
        ),
      });
    }

    return result.sort(
      (first, second) =>
        Number(first.categorySortOrder ?? 0) -
          Number(second.categorySortOrder ?? 0) ||
        String(first.categoryNameId).localeCompare(
          String(second.categoryNameId),
          "id-ID",
        ),
    );
  }, [menuRows]);
  const menuCategoryOptions = menuCatalog.map((category) => ({
    value: category.categoryId,
    label: category.categoryNameId || category.categoryCode,
  }));
  const availableSections = (
    Object.keys(contentSections) as ContentSection[]
  ).filter((section) =>
    section === "landing"
      ? canViewContent || canManageMedia
      : section === "rooms" || section === "library"
        ? canManageMedia
        : canViewMenu,
  );
  const [section, setSection] = useState<ContentSection>(
    availableSections[0] ?? "landing",
  );
  const [landingView, setLandingView] = useState<LandingView>(
    canManageMedia ? "hero" : "versions",
  );
  const [editor, setEditor] = useState<ContentEditor | null>(null);
  const [stockItemId, setStockItemId] = useState("");
  const [menuEditItemId, setMenuEditItemId] = useState("");
  const [menuQuery, setMenuQuery] = useState("");
  const [menuFilter, setMenuFilter] = useState("");
  const [mediaQuery, setMediaQuery] = useState("");
  const [roomPhotoToAdd, setRoomPhotoToAdd] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const editorTrigger = useRef<HTMLButtonElement>(null);
  const paneId = useId();

  useEffect(() => {
    if (editor) editorHeading.current?.focus();
  }, [editor]);

  function openEditor(next: ContentEditor, trigger: HTMLButtonElement) {
    editorTrigger.current = trigger;
    if (editor === next) editorHeading.current?.focus();
    else setEditor(next);
  }

  function returnToList() {
    setEditor(null);
    editorTrigger.current?.focus();
  }

  function selectSection(next: ContentSection) {
    if (next === section) return;
    setEditor(null);
    setSection(next);
  }

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const [files, setFiles] = useState<File[]>([]);
  const [heroVideoFile, setHeroVideoFile] = useState<File | null>(null);
  const [heroVideoTitle, setHeroVideoTitle] = useState("");
  const [heroVideoAltId, setHeroVideoAltId] = useState(
    "Suasana KOOKA Residence Surabaya",
  );
  const [heroVideoAltEn, setHeroVideoAltEn] = useState(
    "The atmosphere at KOOKA Residence Surabaya",
  );
  const [landingImageFile, setLandingImageFile] = useState<File | null>(null);
  const [landingImageTitle, setLandingImageTitle] = useState("");
  const [landingImageAltId, setLandingImageAltId] = useState("");
  const [landingImageAltEn, setLandingImageAltEn] = useState("");
  const [landingImageCaptionId, setLandingImageCaptionId] = useState("");
  const [landingImageCaptionEn, setLandingImageCaptionEn] = useState("");
  const [landingSectionDrafts, setLandingSectionDrafts] = useState<
    Record<string, string[]>
  >({});
  const [landingExistingAssetDrafts, setLandingExistingAssetDrafts] = useState<
    Record<string, string>
  >({});
  const [landingMetadataDrafts, setLandingMetadataDrafts] = useState<
    Record<
      string,
      Partial<
        Record<"title" | "altId" | "altEn" | "captionId" | "captionEn", string>
      >
    >
  >({});
  const [title, setTitle] = useState("");
  const [altId, setAltId] = useState("");
  const [altEn, setAltEn] = useState("");
  const [rights, setRights] = useState("Foto milik KOOKA Residence");
  const [selectedGalleryRoomTypeId, setSelectedGalleryRoomTypeId] =
    useState("");
  const [selectedGalleryAssetIds, setSelectedGalleryAssetIds] = useState<
    string[]
  >([]);
  const [deleteMediaTarget, setDeleteMediaTarget] = useState<JsonRecord | null>(
    null,
  );
  const [deleteMediaReason, setDeleteMediaReason] = useState("");
  const [nameId, setNameId] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [sortOrder, setSortOrder] = useState("0");
  const [categorySortDrafts, setCategorySortDrafts] = useState<
    Record<string, string>
  >({});
  const [itemSortDrafts, setItemSortDrafts] = useState<Record<string, string>>(
    {},
  );
  const [newItemCategoryId, setNewItemCategoryId] = useState("");
  const [newItemNameId, setNewItemNameId] = useState("");
  const [newItemNameEn, setNewItemNameEn] = useState("");
  const [newItemDescriptionId, setNewItemDescriptionId] = useState("");
  const [newItemDescriptionEn, setNewItemDescriptionEn] = useState("");
  const [newItemPrice, setNewItemPrice] = useState("");
  const [newItemTaxProfileId, setNewItemTaxProfileId] = useState("");
  const [newItemReason, setNewItemReason] = useState("Tambah item menu");
  const [newItemEffectiveFrom, setNewItemEffectiveFrom] = useState(today);
  const autoGeneratedCategoryCode = useMemo(() => {
    const nameSeed = (nameId || "KATEGORI")
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9]+/gu, "-")
      .replace(/^-+|-+$/gu, "")
      .toUpperCase()
      .slice(0, 24);
    const matchingCodes = menuCatalog
      .map((category) => category.categoryCode)
      .filter((code) => code.startsWith(`${nameSeed}-`))
      .map((code) => Number(code.slice(nameSeed.length + 1)))
      .filter((value) => Number.isInteger(value) && value > 0);
    const nextSequence = Math.max(0, ...matchingCodes) + 1;
    return `${nameSeed}-${String(nextSequence).padStart(2, "0")}`;
  }, [menuCatalog, nameId]);
  const activeHeroVideo = assets.find((asset) => {
    if (
      String(asset.mediaType) !== "VIDEO" ||
      String(asset.status) !== "PUBLISHED"
    )
      return false;
    const usages = Array.isArray(asset.usages)
      ? (asset.usages as JsonRecord[])
      : [];
    return usages.some(
      (usage) => String(usage.usageType) === "LANDING_HERO_VIDEO",
    );
  });

  function landingSectionAssetIds(section: "experience" | "gallery") {
    const usageType =
      section === "experience"
        ? "LANDING_EXPERIENCE_MEDIA"
        : "LANDING_GALLERY_MEDIA";
    return assets
      .flatMap((asset) => {
        const usages = Array.isArray(asset.usages)
          ? (asset.usages as JsonRecord[])
          : [];
        return usages
          .filter((usage) => String(usage.usageType) === usageType)
          .map((usage) => ({
            assetId: String(asset.id),
            order: Number(usage.sortOrder ?? 0),
          }));
      })
      .sort((left, right) => left.order - right.order)
      .map((item) => item.assetId);
  }

  function landingSectionSelection(section: "experience" | "gallery") {
    return landingSectionDrafts[section] ?? landingSectionAssetIds(section);
  }

  function setLandingSectionSelection(
    section: "experience" | "gallery",
    assetIds: string[],
  ) {
    setLandingSectionDrafts((current) => ({
      ...current,
      [section]: assetIds,
    }));
  }

  function updateLandingMetadataDraft(
    assetId: string,
    field: "title" | "altId" | "altEn" | "captionId" | "captionEn",
    value: string,
  ) {
    setLandingMetadataDrafts((current) => ({
      ...current,
      [assetId]: { ...current[assetId], [field]: value },
    }));
  }

  function roomGalleryAssetIds(roomTypeId: string) {
    if (!roomTypeId) return [];
    return [
      ...new Set(
        assets
          .filter(
            (asset) =>
              String(asset.mediaType) === "IMAGE" &&
              String(asset.status) === "PUBLISHED" &&
              String(asset.scanStatus) === "CLEAN" &&
              Boolean(asset.authenticPropertyMedia),
          )
          .flatMap((asset) => {
            const usages = Array.isArray(asset.usages)
              ? (asset.usages as JsonRecord[])
              : [];
            return usages
              .filter(
                (usage) =>
                  String(usage.targetId) === roomTypeId &&
                  ["ROOM_TYPE_HERO", "ROOM_TYPE_GALLERY"].includes(
                    String(usage.usageType),
                  ),
              )
              .map((usage) => ({
                assetId: String(asset.id),
                order: Number(usage.sortOrder ?? 0),
              }));
          })
          .sort((left, right) => left.order - right.order)
          .map((item) => item.assetId),
      ),
    ];
  }

  function selectGalleryRoomType(roomTypeId: string) {
    setSelectedGalleryRoomTypeId(roomTypeId);
    setRoomPhotoToAdd("");
    resetRoomPhotoUpload();
    setEditor(null);
    setSelectedGalleryAssetIds(roomGalleryAssetIds(roomTypeId));
  }

  const [lifecycleRequest, setLifecycleRequest] = useState<{
    endpoint: string;
    body: JsonRecord;
  } | null>(null);
  const [lifecycleReason, setLifecycleReason] = useState("");
  const selectedMenuCategoryId =
    (menuCategoryOptions.some((option) => option.value === newItemCategoryId)
      ? newItemCategoryId
      : "") ||
    menuCategoryOptions[0]?.value ||
    "";
  function generateMenuItemCode() {
    const selectedCategory =
      menuCatalog.find(
        (category) => category.categoryId === selectedMenuCategoryId,
      ) ?? menuCatalog[0];
    const categoryCode = String(
      selectedCategory?.categoryCode ||
        selectedCategory?.categoryNameId ||
        "MENU",
    )
      .replace(/[^A-Z0-9]/giu, "")
      .slice(0, 8);
    const nameSeed = (newItemNameId || "ITEM")
      .replace(/[^a-zA-Z0-9]/gu, "-")
      .toUpperCase()
      .slice(0, 14);
    const dateSeed = new Date().toISOString().slice(2, 10).replaceAll("-", "");
    const candidatePrefix = `${categoryCode || "MENU"}-${nameSeed || "ITEM"}-${dateSeed}`;
    const existing = menuRows
      .map((item) => String(item.itemCode ?? ""))
      .filter((value) => value.startsWith(`${candidatePrefix}-`))
      .map((value) => Number(value.replace(`${candidatePrefix}-`, "")))
      .filter((value) => Number.isInteger(value) && value > 0)
      .sort((first, second) => first - second);
    const nextSeq = Number(existing.at(-1) ?? 0) + 1;
    const seqSeed = String(nextSeq).padStart(4, "0").slice(-4);
    return `${candidatePrefix}-${seqSeed}`;
  }
  function resetRoomPhotoUpload() {
    setFiles([]);
    setTitle("");
    setAltId("");
    setAltEn("");
    setRights("Foto milik KOOKA Residence");
  }

  function resetLandingPhotoUpload() {
    setLandingImageFile(null);
    setLandingImageTitle("");
    setLandingImageAltId("");
    setLandingImageAltEn("");
    setLandingImageCaptionId("");
    setLandingImageCaptionEn("");
  }

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    if (!canManageMedia) {
      setNotice({
        tone: "error",
        message: "Akses upload media belum aktif untuk role ini.",
      });
      return;
    }
    if (!selectedGalleryRoomTypeId) {
      setNotice({
        tone: "error",
        message: "Pilih jenis kamar tujuan sebelum mengunggah foto.",
      });
      return;
    }
    if (!canPublishMedia) {
      setNotice({
        tone: "error",
        message:
          "Akun ini belum memiliki izin publikasi media untuk menambahkan foto langsung ke kamar.",
      });
      return;
    }
    if (!files.length) {
      setNotice({ tone: "error", message: "Pilih minimal satu foto kamar." });
      return;
    }
    if (selectedGalleryAssetIds.length + files.length > 20) {
      setNotice({
        tone: "error",
        message: "Galeri kamar memuat maksimal 20 foto.",
      });
      return;
    }
    try {
      const uploadedAssetIds: string[] = [];
      for (const [index, file] of files.entries()) {
        const form = new FormData();
        form.set("file", file);
        form.set(
          "title",
          files.length > 1
            ? `${title.trim() || "Foto kamar"} ${index + 1}`
            : title.trim() || file.name,
        );
        form.set(
          "altId",
          files.length > 1 ? `${altId} - foto ${index + 1}` : altId,
        );
        form.set(
          "altEn",
          files.length > 1 ? `${altEn} - photo ${index + 1}` : altEn,
        );
        form.set("rightsSource", rights);
        form.set("authenticPropertyMedia", "true");
        const response = await fetch("/api/staff/admin/media", {
          method: "POST",
          body: form,
        });
        const result: unknown = await response.json();
        if (!response.ok) throw new Error(messageFrom(result));
        const uploadResult = recordOf(result);
        if (String(uploadResult.scanStatus) !== "CLEAN") {
          throw new Error(
            `Foto ${file.name} belum lolos pemeriksaan file dan belum dapat dipublikasikan.`,
          );
        }
        const assetId = String(uploadResult.id ?? "");
        if (!assetId) throw new Error("ID foto hasil upload tidak ditemukan.");
        await post(
          "/api/staff/admin/media",
          {
            action: "PUBLISH",
            assetId,
            reason: "Foto kamar diunggah dan dipublikasikan oleh pengelola",
          },
          "PATCH",
        );
        uploadedAssetIds.push(assetId);
      }
      const galleryAssetIds = [
        ...new Set([...selectedGalleryAssetIds, ...uploadedAssetIds]),
      ];
      await post(
        "/api/staff/admin/media",
        {
          action: "SET_ROOM_GALLERY",
          roomTypeId: selectedGalleryRoomTypeId,
          assetIds: galleryAssetIds,
        },
        "PATCH",
      );
      const roomTypeName = String(
        activeRoomTypes.find(
          (roomType) =>
            String(roomType.roomTypeId) === selectedGalleryRoomTypeId,
        )?.nameId ?? "jenis kamar",
      );
      setNotice({
        tone: "success",
        message: `${files.length} foto berhasil ditambahkan ke ${roomTypeName}.`,
      });
      setSelectedGalleryAssetIds(galleryAssetIds);
      resetRoomPhotoUpload();
      setEditor(null);
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Upload gagal.",
      });
    }
  }

  async function uploadHeroVideo(event: React.FormEvent) {
    event.preventDefault();
    if (!canManageMedia || !canPublishMedia) {
      setNotice({
        tone: "error",
        message:
          "Akun ini belum memiliki izin untuk mengunggah dan mempublikasikan video.",
      });
      return;
    }
    if (!heroVideoFile) {
      setNotice({ tone: "error", message: "Pilih video hero MP4 dahulu." });
      return;
    }
    if (heroVideoFile.type !== "video/mp4") {
      setNotice({
        tone: "error",
        message: "Video hero harus menggunakan format MP4.",
      });
      return;
    }
    if (heroVideoFile.size > 24 * 1024 * 1024) {
      setNotice({
        tone: "error",
        message: "Ukuran video hero maksimal 24 MB.",
      });
      return;
    }
    try {
      const form = new FormData();
      form.set("file", heroVideoFile);
      form.set("title", heroVideoTitle.trim() || "Video hero landing page");
      form.set("altId", heroVideoAltId);
      form.set("altEn", heroVideoAltEn);
      form.set("rightsSource", "Video milik KOOKA Residence");
      form.set("authenticPropertyMedia", "true");
      const response = await fetch("/api/staff/admin/media", {
        method: "POST",
        body: form,
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(messageFrom(result));
      const uploadResult = recordOf(result);
      if (String(uploadResult.scanStatus) !== "CLEAN") {
        throw new Error(
          "Video belum lolos pemeriksaan file dan belum dapat dipublikasikan.",
        );
      }
      const assetId = String(uploadResult.id ?? "");
      if (!assetId) throw new Error("ID video hasil upload tidak ditemukan.");
      await post(
        "/api/staff/admin/media",
        {
          action: "PUBLISH",
          assetId,
          reason: "Video hero diunggah oleh pengelola",
        },
        "PATCH",
      );
      await post(
        "/api/staff/admin/media",
        { action: "SET_LANDING_HERO_VIDEO", assetId },
        "PATCH",
      );
      setHeroVideoFile(null);
      setHeroVideoTitle("");
      setEditor(null);
      setNotice({
        tone: "success",
        message:
          "Video hero berhasil diunggah dan langsung digunakan di landing page.",
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Upload video gagal.",
      });
    }
  }

  async function uploadLandingImage(
    event: React.FormEvent,
    landingImageSection: "experience" | "gallery",
  ) {
    event.preventDefault();
    if (!canManageMedia || !canPublishMedia) {
      setNotice({
        tone: "error",
        message:
          "Akun ini belum memiliki izin untuk mengunggah dan mempublikasikan foto.",
      });
      return;
    }
    if (!landingImageFile) {
      setNotice({ tone: "error", message: "Pilih foto terlebih dahulu." });
      return;
    }
    const currentAssetIds = landingSectionSelection(landingImageSection);
    if (currentAssetIds.length >= 3) {
      setNotice({
        tone: "error",
        message:
          "Bagian ini sudah memiliki 3 foto. Keluarkan salah satu foto terlebih dahulu.",
      });
      return;
    }
    try {
      const form = new FormData();
      form.set("file", landingImageFile);
      form.set("title", landingImageTitle.trim() || landingImageFile.name);
      form.set("altId", landingImageAltId);
      form.set("altEn", landingImageAltEn);
      form.set("captionId", landingImageCaptionId);
      form.set("captionEn", landingImageCaptionEn);
      form.set("rightsSource", "Foto milik KOOKA Residence");
      form.set("authenticPropertyMedia", "true");
      const response = await fetch("/api/staff/admin/media", {
        method: "POST",
        body: form,
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(messageFrom(result));
      const uploadResult = recordOf(result);
      const assetId = String(uploadResult.id ?? "");
      if (!assetId || String(uploadResult.scanStatus) !== "CLEAN") {
        throw new Error(
          "Foto belum lolos pemeriksaan dan belum dapat ditampilkan.",
        );
      }
      await post(
        "/api/staff/admin/media",
        {
          action: "PUBLISH",
          assetId,
          reason: "Foto bagian landing page diunggah oleh pengelola",
        },
        "PATCH",
      );
      const nextAssetIds = [...currentAssetIds, assetId];
      await post(
        "/api/staff/admin/media",
        {
          action: "SET_LANDING_SECTION_MEDIA",
          section: landingImageSection,
          assetIds: nextAssetIds,
        },
        "PATCH",
      );
      resetLandingPhotoUpload();
      setEditor(null);
      setLandingSectionDrafts((current) => {
        const next = { ...current };
        delete next[landingImageSection];
        return next;
      });
      setNotice({
        tone: "success",
        message:
          "Foto berhasil diunggah dan langsung digunakan pada landing page.",
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Upload foto gagal.",
      });
    }
  }

  function moveLandingSectionAsset(
    section: "experience" | "gallery",
    assetId: string,
    direction: -1 | 1,
  ) {
    const current = landingSectionSelection(section);
    const index = current.indexOf(assetId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= current.length) return;
    const next = [...current];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setLandingSectionSelection(section, next);
  }

  function addExistingLandingAsset(section: "experience" | "gallery") {
    const assetId = landingExistingAssetDrafts[section];
    if (!assetId) return;
    const current = landingSectionSelection(section);
    if (current.includes(assetId)) return;
    if (current.length >= 3) {
      setNotice({
        tone: "error",
        message: "Maksimal 3 foto untuk setiap bagian landing page.",
      });
      return;
    }
    setLandingSectionSelection(section, [...current, assetId]);
    setLandingExistingAssetDrafts((drafts) => ({
      ...drafts,
      [section]: "",
    }));
  }

  async function saveLandingSection(section: "experience" | "gallery") {
    const assetIds = landingSectionSelection(section);
    const edits = assetIds.flatMap((assetId) => {
      const asset = assets.find(
        (candidate) => String(candidate.id) === assetId,
      );
      const draft = landingMetadataDrafts[assetId];
      if (!asset || !draft) return [];
      return [
        {
          assetId,
          title: draft.title ?? String(asset.title ?? ""),
          altId: (draft.altId ?? String(asset.altId ?? "")).trim(),
          altEn: (draft.altEn ?? String(asset.altEn ?? "")).trim(),
          captionId: draft.captionId ?? String(asset.captionId ?? ""),
          captionEn: draft.captionEn ?? String(asset.captionEn ?? ""),
        },
      ];
    });
    const missingAlt = edits.find((edit) => !edit.altId || !edit.altEn);
    if (missingAlt) {
      setNotice({
        tone: "error",
        message: `Lengkapi deskripsi aksesibilitas Indonesia dan Inggris untuk ${missingAlt.title || "foto ini"}.`,
      });
      return;
    }
    try {
      for (const edit of edits) {
        await post(
          "/api/staff/admin/media",
          { action: "UPDATE_METADATA", ...edit },
          "PATCH",
        );
      }
      await post(
        "/api/staff/admin/media",
        {
          action: "SET_LANDING_SECTION_MEDIA",
          section,
          assetIds,
        },
        "PATCH",
      );
      setLandingSectionDrafts((current) => {
        const next = { ...current };
        delete next[section];
        return next;
      });
      setLandingMetadataDrafts((current) => {
        const next = { ...current };
        for (const assetId of assetIds) delete next[assetId];
        return next;
      });
      setNotice({
        tone: "success",
        message:
          "Foto, urutan, dan keterangan bagian landing berhasil disimpan.",
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Pengaturan foto landing gagal disimpan.",
      });
    }
  }

  async function publishMedia(assetId: string) {
    try {
      await post(
        "/api/staff/admin/media",
        {
          action: "PUBLISH",
          assetId,
          reason: "Foto asli properti siap ditampilkan",
        },
        "PATCH",
      );
      setNotice({ tone: "success", message: "Foto berhasil dipublikasikan." });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Foto gagal dipublikasikan.",
      });
    }
  }

  async function deleteMedia() {
    if (!deleteMediaTarget) return;
    try {
      await post(
        "/api/staff/admin/media",
        {
          action: "DELETE",
          assetId: String(deleteMediaTarget.id),
          reason: deleteMediaReason,
        },
        "PATCH",
      );
      setDeleteMediaTarget(null);
      setDeleteMediaReason("");
      setNotice({
        tone: "success",
        message: "Media berhasil dihapus dari galeri tersimpan.",
      });
      await load();
    } catch (error) {
      setDeleteMediaTarget(null);
      setDeleteMediaReason("");
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Media gagal dihapus.",
      });
    }
  }

  async function saveRoomGallery() {
    if (!selectedGalleryRoomTypeId || !selectedGalleryAssetIds.length) {
      setNotice({
        tone: "error",
        message: "Pilih jenis kamar dan minimal satu foto.",
      });
      return;
    }
    try {
      await post(
        "/api/staff/admin/media",
        {
          action: "SET_ROOM_GALLERY",
          roomTypeId: selectedGalleryRoomTypeId,
          assetIds: selectedGalleryAssetIds,
        },
        "PATCH",
      );
      setNotice({
        tone: "success",
        message:
          "Galeri kamar tersimpan. Foto pertama menjadi foto utama kamar.",
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Galeri gagal disimpan.",
      });
    }
  }

  function moveGalleryAsset(assetId: string, direction: -1 | 1) {
    setSelectedGalleryAssetIds((current) => {
      const index = current.indexOf(assetId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }
  async function createMenuItem(event: React.FormEvent) {
    event.preventDefault();
    if (!canManageMenu) {
      setNotice({
        tone: "error",
        message: "Akses tambah item menu belum aktif untuk role ini.",
      });
      return;
    }
    const priceIdr = Number(newItemPrice.replace(/\D/gu, ""));
    if (!selectedMenuCategoryId) {
      setNotice({
        tone: "error",
        message: "Silakan pilih kategori menu terlebih dahulu.",
      });
      return;
    }
    const resolvedItemCode = generateMenuItemCode();
    if (!resolvedItemCode.trim()) {
      setNotice({
        tone: "error",
        message:
          "Kode item tidak dapat dibuat, silakan isi nama item terlebih dahulu.",
      });
      return;
    }
    if (!Number.isInteger(priceIdr) || priceIdr < 0) {
      setNotice({
        tone: "error",
        message: "Harga harus berupa angka nominal IDR yang valid.",
      });
      return;
    }
    try {
      await post("/api/staff/admin/menu", {
        action: "CREATE_ITEM_VERSION",
        categoryId: selectedMenuCategoryId,
        itemCode: resolvedItemCode,
        nameId: newItemNameId,
        nameEn: newItemNameEn,
        descriptionId: newItemDescriptionId.trim() || undefined,
        descriptionEn: newItemDescriptionEn.trim() || undefined,
        priceIdr,
        taxProfileVersionId: newItemTaxProfileId.trim() || undefined,
        effectiveFrom: newItemEffectiveFrom,
        reason: newItemReason.trim() || "Tambah item menu",
      });
      setNotice({
        tone: "success",
        message:
          "Item menu berhasil dibuat. Aktifkan item agar dapat digunakan.",
      });
      setNewItemNameId("");
      setNewItemNameEn("");
      setNewItemDescriptionId("");
      setNewItemDescriptionEn("");
      setNewItemPrice("");
      setNewItemTaxProfileId("");
      setNewItemReason("Tambah item menu");
      setEditor(null);
      setNewItemEffectiveFrom(today);
      setMenuFilter(selectedMenuCategoryId);
      setMenuQuery("");
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Item menu tidak dapat dibuat.",
      });
    }
  }
  async function activateMenuItemVersion(versionId: string) {
    try {
      await post("/api/staff/admin/menu", {
        action: "ACTIVATE_ITEM_VERSION",
        versionId,
        reason: "Aktifkan versi menu",
      });
      setNotice({
        tone: "success",
        message: "Versi menu berhasil diaktifkan.",
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Status menu tidak dapat diaktifkan.",
      });
    }
  }
  async function toggleMenuItemAvailability(
    itemId: string,
    available: boolean,
  ) {
    try {
      await post("/api/staff/admin/menu", {
        action: "SET_AVAILABILITY",
        menuItemId: itemId,
        available,
        reason: `Perubahan ketersediaan menu ${itemId}`,
      });
      setNotice({
        tone: "success",
        message: "Ketersediaan menu berhasil diperbarui.",
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Status ketersediaan menu tidak dapat diubah.",
      });
    }
  }
  async function createCategory(event: React.FormEvent) {
    event.preventDefault();
    if (!canManageMenu) {
      setNotice({
        tone: "error",
        message: "Akses tambah kategori belum aktif untuk role ini.",
      });
      return;
    }
    try {
      await post("/api/staff/admin/menu", {
        action: "CREATE_CATEGORY",
        categoryCode: autoGeneratedCategoryCode,
        nameId,
        nameEn,
        sortOrder: Number(sortOrder),
      });
      setNotice({
        tone: "success",
        message: "Kategori menu F&B berhasil dibuat.",
      });
      setNameId("");
      setNameEn("");
      setSortOrder("0");
      setEditor(null);
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Kategori gagal dibuat.",
      });
    }
  }
  async function updateCategorySortOrder(
    categoryId: string,
    defaultValue: number,
  ) {
    if (!canManageMenu) return;
    const order = Number(
      categorySortDrafts[categoryId] ?? String(defaultValue ?? 0),
    );
    if (!Number.isInteger(order) || order < 0) {
      setNotice({
        tone: "error",
        message: "Urutan kategori harus angka bulat 0 atau lebih.",
      });
      return;
    }
    try {
      await post("/api/staff/admin/menu", {
        action: "SET_CATEGORY_SORT_ORDER",
        categoryId,
        sortOrder: order,
        reason: "Atur urutan kategori menu",
      });
      setNotice({
        tone: "success",
        message: "Urutan kategori berhasil disimpan.",
      });
      setCategorySortDrafts((current) => {
        const update = { ...current };
        delete update[categoryId];
        return update;
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Gagal menyimpan urutan kategori.",
      });
    }
  }
  async function updateItemSortOrder(itemId: string, defaultValue: number) {
    if (!canManageMenu) return;
    const order = Number(itemSortDrafts[itemId] ?? String(defaultValue ?? 0));
    if (!Number.isInteger(order) || order < 0) {
      setNotice({
        tone: "error",
        message: "Urutan item harus angka bulat 0 atau lebih.",
      });
      return;
    }
    try {
      await post("/api/staff/admin/menu", {
        action: "SET_ITEM_SORT_ORDER",
        itemId,
        sortOrder: order,
        reason: "Atur urutan item menu",
      });
      setNotice({
        tone: "success",
        message: "Urutan item menu berhasil disimpan.",
      });
      setItemSortDrafts((current) => {
        const update = { ...current };
        delete update[itemId];
        return update;
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Gagal menyimpan urutan item menu.",
      });
    }
  }
  async function lifecycle() {
    if (!lifecycleRequest || lifecycleReason.trim().length < 3) return;
    try {
      await post(lifecycleRequest.endpoint, {
        ...lifecycleRequest.body,
        reason: lifecycleReason.trim(),
      });
      setLifecycleRequest(null);
      setLifecycleReason("");
      setNotice({
        tone: "success",
        message: "Status konten berhasil diperbarui.",
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Tindakan gagal.",
      });
    }
  }
  const landingKey =
    landingView === "experience" || landingView === "gallery"
      ? landingView
      : null;
  const roomGalleryName = String(
    activeRoomTypes.find(
      (room) => room.roomTypeId === selectedGalleryRoomTypeId,
    )?.nameId ?? "",
  );
  const savedRoomPhotoIds = roomGalleryAssetIds(selectedGalleryRoomTypeId);
  const propertyPhotos = assets.filter(isPropertyPhoto);
  const canUpload = canManageMedia && canPublishMedia;
  const selectedRoomPhotos = selectedGalleryAssetIds
    .map((id) => propertyPhotos.find((asset) => asset.id === id))
    .filter((asset): asset is JsonRecord => Boolean(asset));
  const editableRoomPhotos = propertyPhotos.filter(
    (asset) => !selectedGalleryAssetIds.includes(String(asset.id)),
  );
  const filteredAssets = assets.filter((asset) =>
    matchesSearch(
      mediaQuery,
      asset.title,
      asset.mediaType,
      statusLabel(asset.status),
      asset.captionId,
    ),
  );

  let panelTitle = "";
  let panelHint = "";
  let panelAction: ReactNode;
  let panelBody: ReactNode;
  let editorPanel: ReactNode;

  if (section === "landing" && landingView === "hero") {
    panelTitle = "Video utama landing";
    panelHint = activeHeroVideo
      ? "Video yang tampil saat pengunjung membuka website."
      : "Website menampilkan foto utama saat video belum dipasang.";
    if (canUpload) {
      panelAction = (
        <button
          className={styles.primary}
          disabled={busy}
          onClick={(event) => openEditor("hero", event.currentTarget)}
          type="button"
        >
          {activeHeroVideo ? "Ganti video" : "Unggah video"}
        </button>
      );
    }
    if (activeHeroVideo) {
      panelBody = (
        <div className={styles.heroMedia}>
          <video
            controls
            muted
            playsInline
            preload="metadata"
            src={mediaUrl(activeHeroVideo.id)}
          />
          <strong>{String(activeHeroVideo.title || "Video utama")}</strong>
        </div>
      );
    }
    if (editor === "hero" && canUpload) {
      editorPanel = (
        <ContentForm
          title={activeHeroVideo ? "Ganti video utama" : "Unggah video utama"}
          headingRef={editorHeading}
          busy={busy}
          onCancel={returnToList}
          onSubmit={(event) => void run(() => uploadHeroVideo(event))}
          save="Unggah & tampilkan"
          saveDisabled={!heroVideoFile}
        >
          <FileField
            className={styles.contentFile}
            accept="video/mp4,.mp4"
            file={heroVideoFile}
            helper="MP4 maksimal 24 MB"
            label="File video"
            onChange={setHeroVideoFile}
          />
          <label>
            <span>
              Judul internal <small>Opsional</small>
            </span>
            <input
              value={heroVideoTitle}
              placeholder="Contoh: Suasana pagi KOOKA"
              onChange={(event) => setHeroVideoTitle(event.target.value)}
            />
          </label>
          <details className={styles.more}>
            <summary>Deskripsi aksesibilitas</summary>
            <AltFields
              idValue={heroVideoAltId}
              enValue={heroVideoAltEn}
              onId={setHeroVideoAltId}
              onEn={setHeroVideoAltEn}
            />
          </details>
        </ContentForm>
      );
    }
  } else if (section === "landing" && landingKey) {
    const photoIds = landingSectionSelection(landingKey);
    const photosToAdd = propertyPhotos.filter(
      (asset) => !photoIds.includes(String(asset.id)),
    );
    const selectedToAdd = landingExistingAssetDrafts[landingKey] ?? "";
    const hasChanges =
      Boolean(landingSectionDrafts[landingKey]) ||
      photoIds.some((id) => Boolean(landingMetadataDrafts[id]));
    panelTitle = landingViews[landingKey];
    panelHint =
      landingKey === "experience"
        ? "Bagian “The KOOKA feeling” di website."
        : "Kolase foto sebelum bagian lokasi di website.";
    if (canUpload) {
      panelAction = (
        <button
          className={styles.primary}
          disabled={busy || photoIds.length >= 3}
          onClick={(event) => openEditor("landingPhoto", event.currentTarget)}
          type="button"
        >
          Unggah foto
        </button>
      );
    }
    panelBody = (
      <>
        <p className={styles.hint}>
          {photoIds.length}/3 foto
          {photoIds.length >= 3 && canManageMedia
            ? " · Keluarkan satu foto untuk menggantinya."
            : ""}
        </p>
        {photoIds.length ? (
          <ol className={styles.records}>
            {photoIds.map((assetId, index) => {
              const asset = assets.find(
                (candidate) => candidate.id === assetId,
              );
              if (!asset) return null;
              const title = String(asset.title || "Foto landing");
              const draft = landingMetadataDrafts[assetId] ?? {};
              return (
                <li className={styles.photoRecord} key={assetId}>
                  <div className={styles.photoRecordTop}>
                    <PhotoThumb asset={asset} />
                    <div className={styles.recordCopy}>
                      <strong>
                        {index + 1}. {title}
                      </strong>
                      {draft.captionId || asset.captionId ? (
                        <p>{draft.captionId ?? String(asset.captionId)}</p>
                      ) : null}
                    </div>
                    {canManageMedia ? (
                      <PhotoActions
                        busy={busy}
                        index={index}
                        total={photoIds.length}
                        title={title}
                        onMove={(direction) =>
                          moveLandingSectionAsset(
                            landingKey,
                            assetId,
                            direction,
                          )
                        }
                        onRemove={() =>
                          setLandingSectionSelection(
                            landingKey,
                            photoIds.filter((id) => id !== assetId),
                          )
                        }
                      />
                    ) : null}
                  </div>
                  {canManageMedia ? (
                    <details className={styles.more}>
                      <summary>Edit keterangan</summary>
                      <div className={styles.fields}>
                        <label>
                          Keterangan Indonesia
                          <input
                            disabled={busy}
                            value={
                              draft.captionId ?? String(asset.captionId ?? "")
                            }
                            onChange={(event) =>
                              updateLandingMetadataDraft(
                                assetId,
                                "captionId",
                                event.target.value,
                              )
                            }
                          />
                        </label>
                        <label>
                          Keterangan Inggris
                          <input
                            disabled={busy}
                            value={
                              draft.captionEn ?? String(asset.captionEn ?? "")
                            }
                            onChange={(event) =>
                              updateLandingMetadataDraft(
                                assetId,
                                "captionEn",
                                event.target.value,
                              )
                            }
                          />
                        </label>
                        <AltFields
                          disabled={busy}
                          idValue={draft.altId ?? String(asset.altId ?? "")}
                          enValue={draft.altEn ?? String(asset.altEn ?? "")}
                          onId={(value) =>
                            updateLandingMetadataDraft(assetId, "altId", value)
                          }
                          onEn={(value) =>
                            updateLandingMetadataDraft(assetId, "altEn", value)
                          }
                        />
                      </div>
                    </details>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className={styles.empty}>
            Bagian ini memakai foto bawaan website.
          </p>
        )}
        {canManageMedia && photoIds.length < 3 && photosToAdd.length ? (
          <SavedPhotoPicker
            assets={photosToAdd}
            busy={busy}
            value={selectedToAdd}
            onChange={(value) =>
              setLandingExistingAssetDrafts((current) => ({
                ...current,
                [landingKey]: value,
              }))
            }
            onAdd={() => addExistingLandingAsset(landingKey)}
          />
        ) : null}
        {canManageMedia ? (
          <div className={styles.panelActions}>
            <button
              className={styles.primary}
              disabled={busy || !hasChanges}
              onClick={() => void run(() => saveLandingSection(landingKey))}
              type="button"
            >
              Simpan foto & keterangan
            </button>
          </div>
        ) : null}
      </>
    );
    if (editor === "landingPhoto" && canUpload) {
      editorPanel = (
        <ContentForm
          title={`Unggah ke ${landingViews[landingKey].toLowerCase()}`}
          headingRef={editorHeading}
          busy={busy}
          onCancel={returnToList}
          onSubmit={(event) =>
            void run(() => uploadLandingImage(event, landingKey))
          }
          save="Unggah & tampilkan"
          saveDisabled={!landingImageFile || photoIds.length >= 3}
        >
          <FileField
            className={styles.contentFile}
            accept="image/jpeg,image/png"
            file={landingImageFile}
            helper="JPEG atau PNG"
            label="File foto"
            onChange={setLandingImageFile}
          />
          <label>
            Keterangan Indonesia
            <input
              required
              placeholder="Contoh: Halaman tengah"
              value={landingImageCaptionId}
              onChange={(event) => setLandingImageCaptionId(event.target.value)}
            />
          </label>
          <label>
            Keterangan Inggris
            <input
              required
              placeholder="Contoh: Courtyard"
              value={landingImageCaptionEn}
              onChange={(event) => setLandingImageCaptionEn(event.target.value)}
            />
          </label>
          <AltFields
            idValue={landingImageAltId}
            enValue={landingImageAltEn}
            onId={setLandingImageAltId}
            onEn={setLandingImageAltEn}
          />
          <details className={styles.more}>
            <summary>Judul internal</summary>
            <label>
              <span>
                Judul foto <small>Opsional</small>
              </span>
              <input
                value={landingImageTitle}
                onChange={(event) => setLandingImageTitle(event.target.value)}
              />
            </label>
          </details>
        </ContentForm>
      );
    }
  } else if (section === "landing" && landingView === "versions") {
    panelTitle = "Versi halaman";
    panelHint = "Periksa status versi konten yang dikelola melalui CMS.";
    panelBody = pages.length ? (
      <ul className={styles.records}>
        {pages.map((page) => {
          const action =
            page.versionId && page.lifecycleStatus === "DRAFT" && canEditContent
              ? "SUBMIT_REVIEW"
              : page.versionId &&
                  page.lifecycleStatus === "IN_REVIEW" &&
                  canPublishContent
                ? "PUBLISH"
                : null;
          return (
            <li
              className={styles.record}
              key={`${String(page.pageId)}-${String(page.versionId)}`}
            >
              <div className={styles.recordCopy}>
                <strong>{String(page.routeKey)}</strong>
                <p>Versi {String(page.versionNumber ?? "—")}</p>
                <span className={styles.status}>
                  {statusLabel(page.lifecycleStatus ?? page.pageStatus)}
                </span>
              </div>
              {action ? (
                <button
                  className={
                    action === "PUBLISH" ? styles.primary : styles.secondary
                  }
                  disabled={busy}
                  onClick={() => {
                    setLifecycleReason("");
                    setLifecycleRequest({
                      endpoint: "/api/staff/admin/content",
                      body: { action, versionId: page.versionId },
                    });
                  }}
                  type="button"
                >
                  {action === "PUBLISH"
                    ? "Terbitkan versi"
                    : "Ajukan pemeriksaan"}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    ) : (
      <p className={styles.empty}>Belum ada versi halaman di CMS.</p>
    );
  } else if (section === "rooms") {
    panelTitle = "Galeri foto kamar";
    panelHint = "Foto pertama menjadi foto utama jenis kamar.";
    if (selectedGalleryRoomTypeId && canUpload) {
      panelAction = (
        <button
          className={styles.primary}
          disabled={busy || selectedGalleryAssetIds.length >= 20}
          onClick={(event) => openEditor("roomPhoto", event.currentTarget)}
          type="button"
        >
          Unggah foto kamar
        </button>
      );
    }
    panelBody = (
      <>
        <div className={styles.fields}>
          <label>
            Jenis kamar
            <KookaSelect
              disabled={busy}
              onChange={selectGalleryRoomType}
              options={activeRoomTypes.map((room) => ({
                value: String(room.roomTypeId),
                label: String(room.nameId ?? room.code),
              }))}
              placeholder="Pilih jenis kamar"
              value={selectedGalleryRoomTypeId}
            />
          </label>
        </div>
        {selectedGalleryRoomTypeId ? (
          <>
            <p className={styles.hint}>
              {selectedGalleryAssetIds.length}/20 foto
            </p>
            {selectedRoomPhotos.length ? (
              <ol className={styles.records}>
                {selectedRoomPhotos.map((asset, index) => {
                  const id = String(asset.id);
                  const name = String(asset.title || "Foto kamar");
                  return (
                    <li className={styles.photoRecord} key={id}>
                      <div className={styles.photoRecordTop}>
                        <PhotoThumb asset={asset} />
                        <div className={styles.recordCopy}>
                          <strong>
                            {index + 1}. {name}
                          </strong>
                          {index === 0 ? <p>Foto utama</p> : null}
                        </div>
                        {canManageMedia ? (
                          <PhotoActions
                            busy={busy}
                            index={index}
                            total={selectedRoomPhotos.length}
                            title={name}
                            onMove={(direction) =>
                              moveGalleryAsset(id, direction)
                            }
                            onRemove={() =>
                              setSelectedGalleryAssetIds((current) =>
                                current.filter((entry) => entry !== id),
                              )
                            }
                          />
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className={styles.empty}>
                {savedRoomPhotoIds.length
                  ? "Pilih minimal satu foto sebelum menyimpan galeri."
                  : `Belum ada foto untuk ${roomGalleryName || "jenis kamar ini"}.`}
              </p>
            )}
            {canManageMedia &&
            selectedGalleryAssetIds.length < 20 &&
            editableRoomPhotos.length ? (
              <SavedPhotoPicker
                assets={editableRoomPhotos}
                busy={busy}
                value={roomPhotoToAdd}
                onChange={setRoomPhotoToAdd}
                onAdd={() => {
                  setSelectedGalleryAssetIds((current) => [
                    ...new Set([...current, roomPhotoToAdd]),
                  ]);
                  setRoomPhotoToAdd("");
                }}
              />
            ) : null}
            {canManageMedia ? (
              <div className={styles.panelActions}>
                <button
                  className={styles.primary}
                  disabled={
                    busy ||
                    !selectedGalleryAssetIds.length ||
                    selectedGalleryAssetIds.join(",") ===
                      savedRoomPhotoIds.join(",")
                  }
                  onClick={() => void run(saveRoomGallery)}
                  type="button"
                >
                  Simpan galeri kamar
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <p className={styles.empty}>
            {activeRoomTypes.length
              ? "Pilih jenis kamar untuk melihat galeri."
              : "Tambahkan jenis kamar aktif melalui Pengaturan → Kamar."}
          </p>
        )}
      </>
    );
    if (editor === "roomPhoto" && canUpload && selectedGalleryRoomTypeId) {
      editorPanel = (
        <ContentForm
          title="Unggah foto kamar"
          description={roomGalleryName}
          headingRef={editorHeading}
          busy={busy}
          onCancel={returnToList}
          onSubmit={(event) => void run(() => upload(event))}
          save="Unggah & simpan galeri"
          saveDisabled={
            !files.length || selectedGalleryAssetIds.length + files.length > 20
          }
        >
          <MultiFileField
            className={styles.contentFile}
            accept="image/jpeg,image/png"
            files={files}
            maximumFiles={Math.max(0, 20 - selectedGalleryAssetIds.length)}
            helper="Foto asli properti dalam format JPEG atau PNG"
            label="File foto kamar"
            onChange={setFiles}
          />
          <AltFields
            idValue={altId}
            enValue={altEn}
            onId={setAltId}
            onEn={setAltEn}
          />
          <details className={styles.more}>
            <summary>Judul dan kepemilikan</summary>
            <div className={styles.fields}>
              <label>
                <span>
                  Judul internal <small>Opsional</small>
                </span>
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label>
                Kepemilikan foto
                <KookaSelect
                  onChange={setRights}
                  options={[
                    "Foto milik KOOKA Residence",
                    "Foto mitra dengan izin penggunaan",
                  ].map((label) => ({ value: label, label }))}
                  value={rights}
                />
              </label>
            </div>
          </details>
        </ContentForm>
      );
    }
  } else if (section === "library") {
    panelTitle = "Pustaka media";
    panelHint = `${assets.length} file foto dan video`;
    panelBody = (
      <>
        {assets.length ? (
          <input
            className={styles.search}
            type="search"
            aria-label="Cari media"
            placeholder="Cari judul atau status media"
            value={mediaQuery}
            onChange={(event) => setMediaQuery(event.target.value)}
          />
        ) : null}
        {filteredAssets.length ? (
          <ul className={styles.records}>
            {filteredAssets.map((asset) => {
              const id = String(asset.id);
              const name = String(asset.title || "Media tanpa judul");
              const usageCount = rowsOf(asset.usages).length;
              return (
                <li className={styles.photoRecord} key={id}>
                  <div className={styles.photoRecordTop}>
                    {isPublishedPhoto(asset) ? (
                      <PhotoThumb asset={asset} />
                    ) : null}
                    <div className={styles.recordCopy}>
                      <strong>{name}</strong>
                      <p>
                        {asset.mediaType === "VIDEO" ? "Video" : "Foto"}
                        {usageCount ? ` · Dipakai di ${usageCount} bagian` : ""}
                      </p>
                      <span className={styles.status}>
                        {asset.scanStatus === "PENDING"
                          ? "Menunggu pemeriksaan"
                          : statusLabel(asset.status)}
                      </span>
                    </div>
                    {canPublishMedia ? (
                      <div className={styles.rowActions}>
                        {asset.status === "DRAFT" ? (
                          <button
                            className={styles.secondary}
                            aria-label={`Publikasikan ${name}`}
                            disabled={busy}
                            onClick={() => void run(() => publishMedia(id))}
                            type="button"
                          >
                            Publikasikan
                          </button>
                        ) : null}
                        <button
                          className={styles.quiet}
                          aria-label={`Hapus ${name}`}
                          disabled={busy || usageCount > 0}
                          onClick={() => setDeleteMediaTarget(asset)}
                          type="button"
                        >
                          Hapus
                        </button>
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={styles.empty}>
            {mediaQuery.trim() && assets.length
              ? "Tidak ada media yang cocok."
              : "Foto dan video yang diunggah akan muncul di sini."}
          </p>
        )}
      </>
    );
  } else if (section === "menu") {
    const visibleCategories = menuCatalog.filter(
      (category) => !menuFilter || category.categoryId === menuFilter,
    );
    const query = menuQuery.trim();
    const filteredCount = visibleCategories.reduce(
      (count, category) =>
        count +
        category.items.filter((item) =>
          matchesSearch(
            query,
            item.latestVersion?.nameId,
            item.latestVersion?.nameEn,
            item.itemCode,
          ),
        ).length,
      0,
    );
    panelTitle = "Katalog menu F&B";
    panelHint = `${filteredCount} item`;
    if (canManageMenu) {
      panelAction = menuCategoryOptions.length ? (
        <button
          className={styles.primary}
          disabled={busy}
          onClick={(event) => {
            if (menuFilter && editor !== "menuItem")
              setNewItemCategoryId(menuFilter);
            openEditor("menuItem", event.currentTarget);
          }}
          type="button"
        >
          Tambah item menu
        </button>
      ) : (
        <button
          className={styles.secondary}
          disabled={busy}
          onClick={() => selectSection("categories")}
          type="button"
        >
          Atur kategori menu
        </button>
      );
    }
    panelBody = (
      <>
        {menuCatalog.length ? (
          <div className={`${styles.fields} ${styles.commercialPair}`}>
            <label>
              Cari menu
              <input
                type="search"
                value={menuQuery}
                placeholder="Nama atau kode menu"
                onChange={(event) => setMenuQuery(event.target.value)}
              />
            </label>
            <label>
              Kategori
              <KookaSelect
                onChange={setMenuFilter}
                options={[
                  { value: "", label: "Semua kategori" },
                  ...menuCategoryOptions,
                ]}
                value={menuFilter}
              />
            </label>
          </div>
        ) : null}
        {filteredCount ? (
          visibleCategories.map((category) => {
            const items = category.items.filter((item) =>
              matchesSearch(
                query,
                item.latestVersion?.nameId,
                item.latestVersion?.nameEn,
                item.itemCode,
              ),
            );
            if (!items.length) return null;
            return (
              <section className={styles.menuGroup} key={category.categoryId}>
                <h4>{category.categoryNameId || category.categoryCode}</h4>
                <ul className={styles.records}>
                  {items.map((item) => {
                    const latest = item.latestVersion;
                    const name = String(latest?.nameId ?? item.itemCode);
                    const draftVersionId = item.activatableVersionId;
                    const soldOut =
                      item.stockTracked && item.stockQuantity === 0;
                    return (
                      <li className={styles.photoRecord} key={item.itemId}>
                        <div className={styles.photoRecordTop}>
                          <div className={styles.recordCopy}>
                            <strong>{name}</strong>
                            {latest ? (
                              <p className={styles.amount}>
                                {idr(latest.priceIdr)}
                              </p>
                            ) : null}
                            <span
                              className={styles.status}
                              data-stock-empty={soldOut}
                            >
                              {!item.stockTracked
                                ? "Stok tidak dipantau"
                                : soldOut
                                  ? "Stok habis"
                                  : `${item.stockQuantity} ${item.stockUnit} tersedia`}
                            </span>
                            {!item.currentlyAvailable ? (
                              <span className={styles.status}>
                                Tidak tersedia di POS
                              </span>
                            ) : null}
                            {draftVersionId ? (
                              <span className={styles.status}>
                                {statusLabel(
                                  latest?.lifecycleStatus ?? "DRAFT",
                                )}
                              </span>
                            ) : null}
                          </div>
                          {canManageMenu ? (
                            <div className={styles.rowActions}>
                              {draftVersionId ? (
                                <button
                                  className={styles.primary}
                                  aria-label={`Aktifkan versi ${name}`}
                                  disabled={busy}
                                  onClick={() =>
                                    void run(() =>
                                      activateMenuItemVersion(draftVersionId),
                                    )
                                  }
                                  type="button"
                                >
                                  Aktifkan versi
                                </button>
                              ) : null}
                              <button
                                className={styles.secondary}
                                aria-label={`Edit ${name}`}
                                disabled={busy}
                                onClick={(event) => {
                                  setMenuEditItemId(item.itemId);
                                  openEditor("menuEdit", event.currentTarget);
                                }}
                                type="button"
                              >
                                Edit
                              </button>
                              {item.stockTracked ? (
                                <Link
                                  className={styles.secondary}
                                  aria-label={`Kelola stok ${name}`}
                                  href={`/staff/stock?item=${encodeURIComponent(item.itemId)}`}
                                >
                                  Kelola stok
                                </Link>
                              ) : null}
                              <button
                                className={styles.quiet}
                                aria-label={`Atur stok ${name}`}
                                disabled={busy}
                                onClick={(event) => {
                                  setStockItemId(item.itemId);
                                  openEditor(
                                    "stockManage",
                                    event.currentTarget,
                                  );
                                }}
                                type="button"
                              >
                                Atur stok
                              </button>
                            </div>
                          ) : null}
                        </div>
                        <details className={styles.more}>
                          <summary>
                            Detail menu{canManageMenu ? " dan urutan" : ""}
                          </summary>
                          <div className={styles.fields}>
                            <p className={styles.hint}>
                              Kode {item.itemCode}
                              {latest
                                ? ` · ${statusLabel(latest.lifecycleStatus)} · Mulai ${dateLabel(latest.effectiveFrom)}`
                                : ""}
                              {latest?.effectiveTo
                                ? ` hingga ${dateLabel(latest.effectiveTo)}`
                                : ""}
                            </p>
                            {canManageMenu ? (
                              <div className={styles.rowActions}>
                                <button
                                  aria-label={`${item.currentlyAvailable ? "Tandai tidak tersedia" : "Tandai tersedia"}: ${name}`}
                                  className={styles.secondary}
                                  disabled={busy}
                                  onClick={() =>
                                    void run(() =>
                                      toggleMenuItemAvailability(
                                        item.itemId,
                                        !item.currentlyAvailable,
                                      ),
                                    )
                                  }
                                  type="button"
                                >
                                  {item.currentlyAvailable
                                    ? "Tandai tidak tersedia"
                                    : "Tandai tersedia"}
                                </button>
                              </div>
                            ) : null}
                            {canManageMenu ? (
                              <OrderEditor
                                busy={busy}
                                title={name}
                                value={
                                  itemSortDrafts[item.itemId] ??
                                  String(item.itemSortOrder)
                                }
                                initial={item.itemSortOrder}
                                onChange={(value) =>
                                  setItemSortDrafts((current) => ({
                                    ...current,
                                    [item.itemId]: value,
                                  }))
                                }
                                onSave={() =>
                                  void run(() =>
                                    updateItemSortOrder(
                                      item.itemId,
                                      item.itemSortOrder,
                                    ),
                                  )
                                }
                              />
                            ) : null}
                          </div>
                        </details>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        ) : (
          <p className={styles.empty}>
            {query
              ? "Tidak ada menu yang cocok."
              : menuFilter
                ? "Belum ada item di kategori ini."
                : menuCatalog.length
                  ? "Belum ada item menu."
                  : "Siapkan kategori untuk menambahkan item menu."}
          </p>
        )}
      </>
    );
    if (editor === "menuEdit" && canManageMenu) {
      const category = menuCatalog.find((entry) =>
        entry.items.some((item) => item.itemId === menuEditItemId),
      );
      const item = category?.items.find(
        (entry) => entry.itemId === menuEditItemId,
      );
      if (category && item)
        editorPanel = (
          <MenuItemEditor
            busy={busy}
            categoryId={category.categoryId}
            categoryName={category.categoryNameId || category.categoryCode}
            headingRef={editorHeading}
            itemCode={item.itemCode}
            key={`menuEdit:${item.itemId}`}
            latest={item.latestVersion}
            onCancel={returnToList}
            onSaved={async (message) => {
              returnToList();
              await load();
              setNotice({ tone: "success", message });
            }}
            run={run}
            taxes={activeFnbTaxes}
            today={today}
          />
        );
    }
    if (editor === "stockManage" && canManageMenu) {
      const item = menuCatalog
        .flatMap((category) => category.items)
        .find((item) => item.itemId === stockItemId);
      if (item)
        editorPanel = (
          <MenuStockEditor
            busy={busy}
            headingRef={editorHeading}
            item={item}
            key={`${editor}:${item.itemId}`}
            name={String(item.latestVersion?.nameId ?? item.itemCode)}
            onCancel={returnToList}
            onSaved={async (message) => {
              returnToList();
              await load();
              setNotice({ tone: "success", message });
            }}
            run={run}
          />
        );
    }
    if (editor === "menuItem" && canManageMenu) {
      editorPanel = (
        <ContentForm
          title="Tambah item menu"
          headingRef={editorHeading}
          busy={busy}
          onCancel={returnToList}
          onSubmit={(event) => void run(() => createMenuItem(event))}
          save="Simpan sebagai draf"
          saveDisabled={!menuCategoryOptions.length}
        >
          <label>
            Kategori menu
            <KookaSelect
              onChange={setNewItemCategoryId}
              options={menuCategoryOptions}
              placeholder="Pilih kategori"
              required
              value={selectedMenuCategoryId}
            />
          </label>
          <label>
            Nama Indonesia
            <input
              required
              maxLength={160}
              value={newItemNameId}
              onChange={(event) => setNewItemNameId(event.target.value)}
            />
          </label>
          <label>
            Nama Inggris
            <input
              required
              maxLength={160}
              value={newItemNameEn}
              onChange={(event) => setNewItemNameEn(event.target.value)}
            />
          </label>
          <label>
            Harga (IDR)
            <MoneyInput
              ariaLabel="Harga menu"
              className={styles.money}
              required
              value={newItemPrice}
              onChange={setNewItemPrice}
            />
          </label>
          <details className={styles.more}>
            <summary>Deskripsi, pajak, dan jadwal</summary>
            <div className={styles.fields}>
              <label>
                <span>
                  Deskripsi Indonesia <small>Opsional</small>
                </span>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={newItemDescriptionId}
                  onChange={(event) =>
                    setNewItemDescriptionId(event.target.value)
                  }
                />
              </label>
              <label>
                <span>
                  Deskripsi Inggris <small>Opsional</small>
                </span>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={newItemDescriptionEn}
                  onChange={(event) =>
                    setNewItemDescriptionEn(event.target.value)
                  }
                />
              </label>
              <label>
                Pajak menu
                <KookaSelect
                  onChange={setNewItemTaxProfileId}
                  options={[
                    { value: "", label: "Tanpa pajak" },
                    ...activeFnbTaxes.map((tax) => ({
                      value: String(tax.versionId),
                      label: String(tax.name ?? "Pajak F&B"),
                      description: tax.noTax
                        ? undefined
                        : `Pajak ${percent(tax.taxRate)}`,
                    })),
                  ]}
                  value={newItemTaxProfileId}
                />
              </label>
              <label>
                Berlaku mulai
                <input
                  type="date"
                  required
                  value={newItemEffectiveFrom}
                  onChange={(event) =>
                    setNewItemEffectiveFrom(event.target.value)
                  }
                />
              </label>
              <label>
                <span>
                  Catatan perubahan <small>Opsional</small>
                </span>
                <textarea
                  rows={2}
                  minLength={3}
                  maxLength={500}
                  value={newItemReason}
                  onChange={(event) => setNewItemReason(event.target.value)}
                />
              </label>
            </div>
          </details>
        </ContentForm>
      );
    }
  } else if (section === "categories") {
    panelTitle = "Kategori menu";
    panelHint = `${menuCatalog.length} kategori`;
    panelAction = canManageMenu ? (
      <button
        className={styles.primary}
        disabled={busy}
        onClick={(event) => openEditor("category", event.currentTarget)}
        type="button"
      >
        Tambah kategori
      </button>
    ) : null;
    panelBody = menuCatalog.length ? (
      <ul className={styles.records}>
        {menuCatalog.map((category) => {
          const name = category.categoryNameId || category.categoryCode;
          return (
            <li className={styles.photoRecord} key={category.categoryId}>
              <div className={styles.photoRecordTop}>
                <div className={styles.recordCopy}>
                  <strong>{name}</strong>
                  <p>
                    {category.items.length} item · Urutan{" "}
                    {category.categorySortOrder}
                  </p>
                  <span className={styles.status}>
                    {statusLabel(category.categoryStatus)}
                  </span>
                </div>
                <button
                  className={styles.secondary}
                  aria-label={`Lihat menu ${name}`}
                  disabled={busy}
                  onClick={() => {
                    setMenuFilter(category.categoryId);
                    setMenuQuery("");
                    selectSection("menu");
                  }}
                  type="button"
                >
                  Lihat menu
                </button>
              </div>
              {canManageMenu ? (
                <details className={styles.more}>
                  <summary>Atur urutan</summary>
                  <OrderEditor
                    busy={busy}
                    title={name}
                    value={
                      categorySortDrafts[category.categoryId] ??
                      String(category.categorySortOrder)
                    }
                    initial={category.categorySortOrder}
                    onChange={(value) =>
                      setCategorySortDrafts((current) => ({
                        ...current,
                        [category.categoryId]: value,
                      }))
                    }
                    onSave={() =>
                      void run(() =>
                        updateCategorySortOrder(
                          category.categoryId,
                          category.categorySortOrder,
                        ),
                      )
                    }
                  />
                </details>
              ) : null}
            </li>
          );
        })}
      </ul>
    ) : (
      <p className={styles.empty}>Belum ada kategori menu.</p>
    );
    if (editor === "category" && canManageMenu) {
      editorPanel = (
        <ContentForm
          title="Tambah kategori menu"
          headingRef={editorHeading}
          busy={busy}
          onCancel={returnToList}
          onSubmit={(event) => void run(() => createCategory(event))}
          save="Simpan kategori"
        >
          <label>
            Nama Indonesia
            <input
              required
              maxLength={160}
              value={nameId}
              onChange={(event) => setNameId(event.target.value)}
            />
          </label>
          <label>
            Nama Inggris
            <input
              required
              maxLength={160}
              value={nameEn}
              onChange={(event) => setNameEn(event.target.value)}
            />
          </label>
          <details className={styles.more}>
            <summary>Urutan tampil</summary>
            <label>
              <span>
                Posisi kategori <small>Opsional</small>
              </span>
              <input
                min={0}
                max={10000}
                type="number"
                value={sortOrder}
                onChange={(event) => setSortOrder(event.target.value)}
              />
            </label>
          </details>
        </ContentForm>
      );
    }
  }

  return (
    <div className={styles.workspace}>
      <header className={`${styles.heading} ${styles.contentHeader}`}>
        <div>
          <h2>Landing &amp; menu</h2>
          <p>Kelola tampilan website dan katalog yang digunakan di POS.</p>
        </div>
        {availableSections.includes("landing") ? (
          <a
            className={styles.contentLink}
            href="/"
            target="_blank"
            rel="noreferrer"
          >
            Lihat website <span aria-hidden="true">↗</span>
          </a>
        ) : null}
      </header>
      <nav
        className={`${styles.tabs} ${styles.contentTabs}`}
        aria-label="Bagian landing dan menu"
      >
        {availableSections.map((key) => (
          <button
            aria-controls={`${paneId}-panel`}
            aria-pressed={key === section}
            disabled={busy}
            id={`${paneId}-${key}`}
            key={key}
            onClick={() => selectSection(key)}
            type="button"
          >
            {contentSections[key]}
          </button>
        ))}
      </nav>
      <section
        className={styles.contentPane}
        id={`${paneId}-panel`}
        aria-labelledby={`${paneId}-${section}`}
      >
        {section === "landing" ? (
          <div className={styles.fields}>
            <label className={styles.landingSelector}>
              Bagian website
              <KookaSelect
                disabled={busy}
                onChange={(next) => {
                  setEditor(null);
                  setLandingView(next as LandingView);
                }}
                options={(Object.keys(landingViews) as LandingView[])
                  .filter((key) =>
                    key === "versions" ? canViewContent : canManageMedia,
                  )
                  .map((key) => ({ value: key, label: landingViews[key] }))}
                value={landingView}
              />
            </label>
          </div>
        ) : null}
        <div className={styles.columns} data-editor={Boolean(editorPanel)}>
          <section
            className={styles.listPanel}
            aria-labelledby={`${paneId}-list`}
          >
            <header className={styles.listHeader}>
              <div>
                <h3 id={`${paneId}-list`}>{panelTitle}</h3>
                {panelHint ? <p>{panelHint}</p> : null}
              </div>
              {panelAction}
            </header>
            {loading && !panelBody ? (
              <p className={styles.empty}>Memuat data…</p>
            ) : (
              panelBody
            )}
          </section>
          {editorPanel}
        </div>
      </section>
      <ReasonDialog
        confirmLabel={busy ? "Memproses…" : "Lanjutkan tindakan"}
        description="Alasan akan dicatat bersama perubahan status konten."
        onCancel={() => {
          if (busy) return;
          setLifecycleRequest(null);
          setLifecycleReason("");
        }}
        onChange={setLifecycleReason}
        onConfirm={() => void run(lifecycle)}
        open={Boolean(lifecycleRequest)}
        title="Konfirmasi perubahan konten"
        value={lifecycleReason}
      />
      <ReasonDialog
        confirmLabel={busy ? "Menghapus…" : "Hapus media"}
        description={`Hapus “${String(deleteMediaTarget?.title || "Media tanpa judul")}” dari pustaka dan penyimpanan?`}
        label="Alasan penghapusan"
        onCancel={() => {
          if (busy) return;
          setDeleteMediaTarget(null);
          setDeleteMediaReason("");
        }}
        onChange={setDeleteMediaReason}
        onConfirm={() => void run(deleteMedia)}
        open={Boolean(deleteMediaTarget)}
        title="Hapus media tersimpan?"
        value={deleteMediaReason}
      />
    </div>
  );
}

function mediaUrl(id: unknown) {
  return `/api/content/media/${encodeURIComponent(String(id))}`;
}

function PhotoThumb({ asset }: { asset: JsonRecord }) {
  return (
    <Image
      className={styles.photoThumb}
      alt={String(asset.altId ?? asset.title ?? "Foto KOOKA")}
      height={76}
      width={112}
      src={mediaUrl(asset.id)}
      unoptimized
    />
  );
}

function PhotoActions({
  busy,
  index,
  total,
  title,
  onMove,
  onRemove,
}: {
  busy: boolean;
  index: number;
  total: number;
  title: string;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) {
  return (
    <div className={styles.rowActions}>
      <button
        className={styles.secondary}
        aria-label={`Naikkan urutan ${title}`}
        disabled={busy || index === 0}
        onClick={() => onMove(-1)}
        type="button"
      >
        ↑
      </button>
      <button
        className={styles.secondary}
        aria-label={`Turunkan urutan ${title}`}
        disabled={busy || index >= total - 1}
        onClick={() => onMove(1)}
        type="button"
      >
        ↓
      </button>
      <button
        className={styles.quiet}
        aria-label={`Keluarkan ${title}`}
        disabled={busy}
        onClick={onRemove}
        type="button"
      >
        Keluarkan
      </button>
    </div>
  );
}

function SavedPhotoPicker({
  assets,
  busy,
  value,
  onChange,
  onAdd,
}: {
  assets: JsonRecord[];
  busy: boolean;
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
}) {
  return (
    <div className={`${styles.fields} ${styles.inlineField}`}>
      <label>
        Foto dari pustaka
        <KookaSelect
          disabled={busy}
          emptyMessage="Belum ada foto tersimpan"
          onChange={onChange}
          options={assets.map((asset) => ({
            value: String(asset.id),
            label: String(asset.title || "Foto tanpa judul"),
          }))}
          placeholder="Pilih foto tersimpan"
          value={value}
        />
      </label>
      <button
        className={styles.secondary}
        disabled={busy || !assets.some((asset) => asset.id === value)}
        onClick={onAdd}
        type="button"
      >
        Tambahkan
      </button>
    </div>
  );
}

function AltFields({
  disabled,
  idValue,
  enValue,
  onId,
  onEn,
}: {
  disabled?: boolean;
  idValue: string;
  enValue: string;
  onId: (value: string) => void;
  onEn: (value: string) => void;
}) {
  return (
    <div className={styles.fields}>
      <label>
        Deskripsi aksesibilitas Indonesia
        <input
          disabled={disabled}
          placeholder="Jelaskan isi media secara singkat"
          maxLength={1000}
          required
          value={idValue}
          onChange={(event) => onId(event.target.value)}
        />
      </label>
      <label>
        Deskripsi aksesibilitas Inggris
        <input
          disabled={disabled}
          placeholder="Describe the media briefly"
          maxLength={1000}
          required
          value={enValue}
          onChange={(event) => onEn(event.target.value)}
        />
      </label>
    </div>
  );
}

function OrderEditor({
  busy,
  title,
  value,
  initial,
  onChange,
  onSave,
}: {
  busy: boolean;
  title: string;
  value: string;
  initial: number;
  onChange: (value: string) => void;
  onSave: () => void;
}) {
  const order = Number(value);
  const valid =
    Boolean(value.trim()) &&
    Number.isInteger(order) &&
    order >= 0 &&
    order <= 10000;
  return (
    <div className={`${styles.fields} ${styles.orderField}`}>
      <label>
        Urutan tampil
        <input
          aria-label={`Urutan ${title}`}
          disabled={busy}
          min={0}
          max={10000}
          type="number"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      <button
        className={styles.secondary}
        disabled={busy || !valid || order === initial}
        onClick={onSave}
        type="button"
      >
        Simpan urutan
      </button>
    </div>
  );
}

function MenuItemEditor({
  busy,
  categoryId,
  categoryName,
  headingRef,
  itemCode,
  latest,
  onCancel,
  onSaved,
  run,
  taxes,
  today,
}: {
  busy: boolean;
  categoryId: string;
  categoryName: string;
  headingRef: Ref<HTMLHeadingElement>;
  itemCode: string;
  latest?: JsonRecord;
  onCancel: () => void;
  onSaved: (message: string) => Promise<void>;
  run: (action: () => Promise<void>) => Promise<void>;
  taxes: JsonRecord[];
  today: string;
}) {
  const text = (value: unknown) =>
    value === null || value === undefined ? "" : String(value);
  const [nameId, setNameId] = useState(text(latest?.nameId));
  const [nameEn, setNameEn] = useState(text(latest?.nameEn));
  const [descriptionId, setDescriptionId] = useState(
    text(latest?.descriptionId),
  );
  const [descriptionEn, setDescriptionEn] = useState(
    text(latest?.descriptionEn),
  );
  const [price, setPrice] = useState(
    latest?.priceIdr !== undefined && latest?.priceIdr !== null
      ? String(Math.round(Number(latest.priceIdr)))
      : "",
  );
  const [taxProfileId, setTaxProfileId] = useState(() => {
    const current = text(latest?.taxProfileVersionId);
    return taxes.some((tax) => String(tax.versionId) === current)
      ? current
      : "";
  });
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [reason, setReason] = useState("Ubah item menu");
  const [saveError, setSaveError] = useState("");
  const request = useRef<{ payload: string; key: string } | null>(null);
  const name = text(latest?.nameId) || itemCode;

  async function save() {
    const priceIdr = Number(price.replace(/\D/gu, ""));
    if (!price.trim() || !Number.isInteger(priceIdr) || priceIdr < 0) {
      setSaveError("Harga harus berupa angka nominal IDR yang valid.");
      return;
    }
    const body = {
      action: "CREATE_ITEM_VERSION",
      categoryId,
      itemCode,
      nameId: nameId.trim(),
      nameEn: nameEn.trim(),
      descriptionId: descriptionId.trim() || undefined,
      descriptionEn: descriptionEn.trim() || undefined,
      priceIdr,
      taxProfileVersionId: taxProfileId || undefined,
      effectiveFrom,
      reason: reason.trim() || "Ubah item menu",
    };
    const payload = JSON.stringify(body);
    if (request.current?.payload !== payload)
      request.current = { payload, key: key(body.action) };
    setSaveError("");
    try {
      const created = await post(
        "/api/staff/admin/menu",
        body,
        "POST",
        request.current.key,
      );
      request.current = null;
      const startsNow = effectiveFrom <= today;
      if (startsNow)
        await post("/api/staff/admin/menu", {
          action: "ACTIVATE_ITEM_VERSION",
          versionId: String(created.versionId),
          reason: body.reason,
        });
      await onSaved(
        startsNow
          ? `${nameId.trim() || name} berhasil diperbarui.`
          : `Perubahan ${nameId.trim() || name} disimpan sebagai draf. Aktifkan versi saat tanggal berlaku tiba.`,
      );
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Item menu gagal diperbarui.",
      );
    }
  }

  return (
    <ContentForm
      title="Edit item menu"
      description={name}
      headingRef={headingRef}
      busy={busy}
      onCancel={onCancel}
      onSubmit={() => void run(save)}
      save="Simpan perubahan"
    >
      <p className={styles.hint}>
        Kategori {categoryName}
      </p>
      <label>
        Nama Indonesia
        <input
          required
          maxLength={160}
          value={nameId}
          onChange={(event) => setNameId(event.target.value)}
        />
      </label>
      <label>
        Nama Inggris
        <input
          required
          maxLength={160}
          value={nameEn}
          onChange={(event) => setNameEn(event.target.value)}
        />
      </label>
      <label>
        Harga (IDR)
        <MoneyInput
          ariaLabel="Harga menu"
          className={styles.money}
          required
          value={price}
          onChange={setPrice}
        />
      </label>
      <details className={styles.more}>
        <summary>Deskripsi, pajak, dan jadwal</summary>
        <div className={styles.fields}>
          <label>
            <span>
              Deskripsi Indonesia <small>Opsional</small>
            </span>
            <textarea
              rows={2}
              maxLength={2000}
              value={descriptionId}
              onChange={(event) => setDescriptionId(event.target.value)}
            />
          </label>
          <label>
            <span>
              Deskripsi Inggris <small>Opsional</small>
            </span>
            <textarea
              rows={2}
              maxLength={2000}
              value={descriptionEn}
              onChange={(event) => setDescriptionEn(event.target.value)}
            />
          </label>
          <label>
            Pajak menu
            <KookaSelect
              onChange={setTaxProfileId}
              options={[
                { value: "", label: "Tanpa pajak" },
                ...taxes.map((tax) => ({
                  value: String(tax.versionId),
                  label: String(tax.name ?? "Pajak F&B"),
                  description: tax.noTax
                    ? undefined
                    : `Pajak ${percent(tax.taxRate)}`,
                })),
              ]}
              value={taxProfileId}
            />
          </label>
          <label>
            Berlaku mulai
            <input
              type="date"
              required
              min={today}
              value={effectiveFrom}
              onChange={(event) => setEffectiveFrom(event.target.value)}
            />
          </label>
          <p className={styles.hint}>
            Perubahan yang berlaku hari ini langsung dipakai di POS. Tanggal
            setelah hari ini disimpan sebagai draf.
          </p>
          <label>
            <span>
              Catatan perubahan <small>Opsional</small>
            </span>
            <textarea
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        </div>
      </details>
      {saveError ? (
        <p className={styles.stockError} role="alert">
          {saveError}
        </p>
      ) : null}
    </ContentForm>
  );
}

type StockMovement = {
  id: string;
  quantityDelta: number;
  isCorrection: boolean;
  unit: FnbStockUnit;
  note: string | null;
  createdAt: string;
  orderCode: string | null;
};

function stockMovementLabel(movement: StockMovement) {
  if (movement.isCorrection) return "Koreksi stok";
  if (movement.orderCode)
    return movement.quantityDelta > 0
      ? `Pengembalian stok · ${movement.orderCode}`
      : `Pesanan ${movement.orderCode}`;
  return "Stok masuk";
}

function MenuStockEditor({
  busy,
  headingRef,
  item,
  name,
  onCancel,
  onSaved,
  run,
}: {
  busy: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  item: MenuStockItem;
  name: string;
  onCancel: () => void;
  onSaved: (message: string) => Promise<void>;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  const [tracked, setTracked] = useState(item.stockTracked);
  const [unit, setUnit] = useState(item.stockUnit);
  const [movements, setMovements] = useState<StockMovement[]>();
  const [historyError, setHistoryError] = useState(false);
  const [saveError, setSaveError] = useState("");
  const request = useRef<{ payload: string; key: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(
      `/api/staff/admin/menu?stockItemId=${encodeURIComponent(item.itemId)}`,
      {
        signal: controller.signal,
        cache: "no-store",
      },
    )
      .then(async (response) => {
        if (!response.ok) throw new Error("Riwayat stok gagal dimuat.");
        const rows = (await response.json()) as StockMovement[];
        if (!controller.signal.aborted) setMovements(rows);
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistoryError(true);
      });
    return () => controller.abort();
  }, [item.itemId]);

  async function save() {
    const body = {
      action: "SET_STOCK_TRACKING",
      menuItemId: item.itemId,
      tracked,
      unit,
    };
    const payload = JSON.stringify(body);
    if (request.current?.payload !== payload)
      request.current = { payload, key: key(body.action) };
    setSaveError("");
    try {
      await post("/api/staff/admin/menu", body, "POST", request.current.key);
      request.current = null;
      await onSaved(
        `Pantau stok ${name} ${tracked ? "diaktifkan" : "dinonaktifkan"}.`,
      );
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Stok gagal disimpan.",
      );
    }
  }

  return (
    <ContentForm
      title="Atur stok"
      description={name}
      headingRef={headingRef}
      busy={busy}
      onCancel={onCancel}
      onSubmit={() => void run(save)}
      save="Simpan pengaturan"
    >
      <label className={styles.stockToggle}>
        <input
          checked={tracked}
          onChange={(event) => setTracked(event.target.checked)}
          type="checkbox"
        />
        <span>
          Pantau stok{" "}
          <small>Stok berkurang saat pesanan disimpan di POS.</small>
        </span>
      </label>
      {tracked ? (
        <label>
          Satuan stok
          <KookaSelect
            onChange={(next) => {
              const selected = fnbStockUnits.find((entry) => entry === next);
              if (selected) setUnit(selected);
            }}
            options={fnbStockUnits.map((entry) => ({
              value: entry,
              label: entry,
            }))}
            value={unit}
          />
        </label>
      ) : null}
      {item.stockTracked ? (
        <dl className={styles.stockSummary}>
          <div>
            <dt>Stok saat ini</dt>
            <dd>
              {item.stockQuantity} {item.stockUnit}
            </dd>
          </div>
        </dl>
      ) : null}
      <p className={styles.hint}>
        Tambah dan koreksi jumlah stok dilakukan di menu{" "}
        {item.stockTracked ? (
          <Link
            href={`/staff/stock?item=${encodeURIComponent(item.itemId)}`}
          >
            Stok
          </Link>
        ) : (
          "Stok"
        )}
        . Produk muncul di sana setelah Pantau stok diaktifkan.
      </p>
      <section className={styles.stockHistory} aria-label="Riwayat stok">
        <h4>Riwayat stok</h4>
        {historyError ? (
          <p className={styles.hint} role="status">
            Riwayat stok gagal dimuat.
          </p>
        ) : !movements ? (
          <p className={styles.hint} role="status">
            Memuat riwayat stok…
          </p>
        ) : movements.length ? (
          <ul>
            {movements.map((movement) => (
              <li key={movement.id}>
                <div>
                  <strong>{stockMovementLabel(movement)}</strong>
                  <small>
                    {dateLabel(movement.createdAt)}
                    {movement.note ? ` · ${movement.note}` : ""}
                  </small>
                </div>
                <strong>
                  {movement.quantityDelta > 0 ? "+" : ""}
                  {movement.quantityDelta} {movement.unit}
                </strong>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.hint}>Belum ada perubahan stok.</p>
        )}
      </section>
      {saveError ? (
        <p className={styles.stockError} role="alert">
          {saveError}
        </p>
      ) : null}
    </ContentForm>
  );
}

function ContentForm({
  busy,
  children,
  description,
  headingRef,
  onCancel,
  onSubmit,
  save,
  saveDisabled = false,
  title,
}: {
  busy: boolean;
  children: ReactNode;
  description?: string;
  headingRef: Ref<HTMLHeadingElement>;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  save: string;
  saveDisabled?: boolean;
  title: string;
}) {
  const id = useId();
  return (
    <section className={styles.editorPanel} aria-labelledby={id}>
      <header className={styles.editorHeader}>
        <h3 id={id} ref={headingRef} tabIndex={-1}>
          {title}
        </h3>
        {description ? <p>{description}</p> : null}
      </header>
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(event);
        }}
        onInvalid={(event) => {
          if (!(event.target instanceof HTMLElement)) return;
          const details = event.target.closest("details");
          if (details) details.open = true;
        }}
      >
        <fieldset className={styles.fields} disabled={busy}>
          {children}
        </fieldset>
        <div className={styles.formFooter}>
          <button
            className={styles.secondary}
            disabled={busy}
            onClick={onCancel}
            type="button"
          >
            Batal
          </button>
          <button
            className={styles.primary}
            disabled={busy || saveDisabled}
            type="submit"
          >
            {busy ? "Memproses…" : save}
          </button>
        </div>
      </form>
    </section>
  );
}
