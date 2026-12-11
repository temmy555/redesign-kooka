# Seed setup awal production

Data setup yang sudah dirapikan di lokal (property, staf, role & akses, tipe
kamar, nomor kamar, harga, pajak, metode pembayaran termasuk QRIS, konten
landing page, foto, menu F&B, template notifikasi) dipindahkan ke database
production yang masih kosong dalam satu langkah.

Tidak ikut: tamu, booking, masa inap, tagihan, pembayaran, dokumen check-in,
riwayat audit, sesi login. Nomor urut invoice/kuitansi mulai lagi dari 1.

## 1. Ekspor dari lokal

```bash
npm run db:migrate          # pastikan lokal di versi skema terbaru
npm run seed:export         # hasil: seed/production-bundle/
```

Folder `seed/` sudah di-.gitignore. Isinya ada hash password staf dan nomor
rekening (dibuka dari enkripsi lokal, lalu dienkripsi ulang dengan kunci
production saat impor). Jangan dibagikan atau di-commit.

## 2. Kirim ke server

```bash
scp -r seed/production-bundle ubuntu@<server>:~/kooka/seed-bundle
ssh ubuntu@<server> 'chmod -R a+rX ~/kooka/seed-bundle'
```

`a+rX` diperlukan karena container berjalan sebagai user `kooka`.

## 3. Impor di server (database production masih kosong)

```bash
cd ~/kooka
docker compose --env-file .env.production -f infra/compose.production.yaml up -d postgres
# cek dulu (tidak mengubah apa pun):
docker compose --env-file .env.production -f infra/compose.production.yaml \
  run --rm -v ~/kooka/seed-bundle:/seed:ro app node scripts/seed-import.mjs /seed
# muat:
docker compose --env-file .env.production -f infra/compose.production.yaml \
  run --rm -v ~/kooka/seed-bundle:/seed:ro app node scripts/seed-import.mjs /seed --yes
docker compose --env-file .env.production -f infra/compose.production.yaml up -d
rm -rf ~/kooka/seed-bundle
```

Perilaku:

- Menjalankan migrasi lebih dulu, lalu menolak bila bundle berasal dari skema
  yang lebih baru dari aplikasi di server.
- Menolak bila database tujuan sudah berisi property, user, atau booking.
  Seed hanya untuk setup awal, bukan sinkronisasi berulang.
- Semua dalam satu transaksi: gagal di tengah berarti tidak ada data masuk.
- Foto disalin ke `PRIVATE_STORAGE_ROOT` dan dicek checksum-nya.
- Role dicocokkan lewat kode; pengaturan Role & akses dari lokal menggantikan
  bawaan migrasi.
- Butuh user database superuser (`POSTGRES_USER` di compose production).
- Staf login dengan password yang sama seperti di lokal; minta ganti setelah
  login pertama.
- Stok menu F&B tidak ikut (riwayat stok adalah transaksi); isi stok awal di
  menu Stok setelah go-live.
