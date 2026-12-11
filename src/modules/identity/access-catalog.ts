/**
 * Pengelompokan izin per menu untuk Pengaturan → Role & akses.
 *
 * Satu baris = satu menu yang dikenal staf. Setiap kolom (Lihat, Kelola,
 * Setujui) berisi satu atau lebih kode izin; kolom tercentang bila semua
 * kodenya dimiliki role. Kode izin yang ada di database tetapi belum
 * dikelompokkan di sini tetap ditampilkan di grup "Lainnya".
 */
export const accessColumns = ["Lihat", "Kelola", "Setujui"] as const;

export type AccessRow = {
  label: string;
  hint: string;
  sensitive?: boolean;
  columns: [string[] | null, string[] | null, string[] | null];
};

export type AccessGroup = { name: string; rows: AccessRow[] };

export const lockedRoleCodes = new Set(["OWNER"]);

export const accessCatalog: AccessGroup[] = [
  {
    name: "Beranda",
    rows: [
      { label: "Hari ini", hint: "Ringkasan kedatangan, keberangkatan, dan tagihan hari ini", columns: [["dashboard.view"], null, null] },
    ],
  },
  {
    name: "Front Office",
    rows: [
      { label: "Booking & reservasi", hint: "Buat dan ubah booking", columns: [null, ["booking.manage"], null] },
      { label: "Check-in & tamu menginap", hint: "Check-in, pindah kamar, check-out", columns: [null, ["stay.manage"], null] },
      { label: "Pembayaran kamar", hint: "Catat, verifikasi, refund", columns: [null, ["payment.manage"], null] },
      { label: "Invoice & kuitansi", hint: "Terbitkan dokumen tagihan", columns: [null, ["financial.document.manage"], null] },
      { label: "Papan kamar", hint: "Status kamar hari ini", columns: [["room.board.view"], null, null] },
      { label: "Tutup hari operasional", hint: "Pergantian hari dan no-show", columns: [null, ["daily_operations.manage"], null] },
      { label: "Rekonsiliasi", hint: "Cek kesesuaian data keuangan", columns: [null, ["reconciliation.manage"], null] },
    ],
  },
  {
    name: "Housekeeping",
    rows: [
      { label: "Tugas kebersihan & perawatan", hint: "Jadwal dan status pembersihan", columns: [null, ["housekeeping.task.manage"], null] },
      { label: "Catatan kamar", hint: "Catatan internal per kamar", columns: [null, ["housekeeping.note.manage"], null] },
      { label: "Barang tertinggal", hint: "Catat dan serahkan barang tamu", columns: [null, ["lost_found.manage"], null] },
    ],
  },
  {
    name: "POS F&B",
    rows: [
      { label: "Pesanan POS", hint: "Buat, simpan, dan batalkan pesanan", columns: [null, ["fnb.order.manage"], null] },
      { label: "Bayar & tagih ke kamar", hint: "Terima pembayaran, cetak nota", columns: [null, ["fnb.charge.manage"], null] },
      { label: "Cari tamu kamar", hint: "Nama tamu utama per nomor kamar", columns: [["fnb.guest_lookup.view"], null, null] },
    ],
  },
  {
    name: "Absensi",
    rows: [
      { label: "Absensi pribadi", hint: "Absen masuk/keluar akun sendiri", columns: [["attendance.self.view"], null, null] },
      { label: "Lokasi absensi", hint: "Titik dan radius absensi", columns: [["attendance.location.view"], ["attendance.location.manage"], null] },
      { label: "Laporan absensi", hint: "Rekap absensi semua staf", columns: [["attendance.report.view"], null, null] },
    ],
  },
  {
    name: "Pengaturan",
    rows: [
      { label: "Properti & waktu", hint: "Profil properti, jam operasional", columns: [["configuration.view"], ["configuration.manage"], ["configuration.approve"]] },
      { label: "Kamar", hint: "Unit, jenis kamar, fasilitas", columns: [["room_master.view"], ["room_master.manage"], null] },
      { label: "Harga · Menu F&B · Stok", hint: "Satu izin dipakai bersama tiga menu ini", columns: [["commercial.view"], ["commercial.manage"], ["commercial.approve"]] },
      { label: "Konten landing page", hint: "Teks, foto kamar, galeri", columns: [["cms.content.view", "cms.preview"], ["cms.content.edit"], ["cms.content.review", "cms.content.publish"]] },
      { label: "Pustaka media", hint: "Unggah dan terbitkan foto/video", columns: [null, ["cms.media.manage"], ["cms.media.publish"]] },
      { label: "Staf", hint: "Tambah dan edit akun staf", columns: [null, ["identity.employee.manage"], null] },
      { label: "Role & akses", hint: "Beri akses ke staf, atur halaman ini", columns: [null, ["identity.role.manage", "identity.permission.manage"], null] },
      { label: "Riwayat audit", hint: "Siapa mengubah apa dan kapan", columns: [["audit.view"], null, null] },
      { label: "Keamanan & retensi data", hint: "Aturan keamanan dan penyimpanan", columns: [null, ["security.config.manage"], null] },
    ],
  },
  {
    name: "Laporan",
    rows: [
      { label: "Laporan operasional", hint: "Kelola = boleh mengunduh laporan", columns: [["report.view"], ["report.export"], null] },
    ],
  },
  {
    name: "Data sensitif",
    rows: [
      { label: "Foto KTP / paspor tamu", hint: "Dokumen identitas saat check-in", sensitive: true, columns: [["guest.identity_document.view"], null, null] },
      { label: "Tanda tangan tamu", hint: "Tanda tangan formulir registrasi", sensitive: true, columns: [["guest.signature.view"], null, null] },
      { label: "Bukti pembayaran", hint: "Lampiran transfer dan refund", sensitive: true, columns: [["payment.evidence.view"], null, null] },
      { label: "Selfie absensi", hint: "Foto saat staf absen", sensitive: true, columns: [["attendance.selfie.view"], null, null] },
      { label: "Export data pribadi", hint: "Unduh data tamu atau keuangan", sensitive: true, columns: [null, ["data.export"], null] },
    ],
  },
];

export const catalogedPermissionCodes = new Set(
  accessCatalog.flatMap((group) =>
    group.rows.flatMap((row) => row.columns.flatMap((codes) => codes ?? [])),
  ),
);
