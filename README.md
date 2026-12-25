# padepokanagile.id

Situs Padepokan Agile (Astro) dan aplikasi training di `/kelas/`.

## Menjalankan di lokal

```sh
npm ci
npm run api   # backend lokal di http://localhost:8787 (Node + SQLite, data di server/data.db)
npm run dev   # situs di http://localhost:4321, buka /kelas/
```

Butuh Node 24 atau lebih baru (backend memakai `node:sqlite`).

## Fitur training

1. **Masuk.** Backend lokal belum tersambung ke Google: masuk dengan email apa saja. Pengguna pertama menjadi admin, atau atur `ADMIN_EMAILS=a@x.id,b@y.id` saat menjalankan `npm run api`.
   Setelah masuk, setiap pengguna wajib mengisi nomor WhatsApp (tabel `contacts`). Nomornya hanya untuk urusan kelas, dan hanya terlihat oleh pemiliknya, admin, dan pengajar kelas yang sudah ia bayar. Jangan dipakai untuk promosi: itu janji di pop-up dan Kebijakan Privasi.
2. **Admin membuat training** (judul, gambar banner, durasi, harga, tautan dan judul produk Lynk.id). Banner diunggah dan dipotong 5:2 di halaman itu, lalu disimpan di bucket Supabase Storage `banners`.
3. **Pengguna membuka kelas** untuk sebuah training (jadwal, kuota, tautan ruang online). Sebelum pengajuan pertama, ia mengirim tanda tangan (digambar atau dari foto). Admin menyetujui tanda tangannya dulu, baru kelasnya; kelas tampil setelah itu. Tanda tangan Harindra tetap, di `src/training/ttd-harindra.png`; milik pengajar dan Product Owner ada di tabel `signatures`.
4. **Pengguna membeli.** Pesanan dibuat, pembeli membayar di Lynk.id, lalu webhook Lynk.id melunasi pesanan. Tautan ruang online baru terlihat setelah lunas.
5. **Pengajar mencatat kehadiran** di tab Mengajar, sejak kelas dimulai (setelah selesai, kelasnya ada di bagian Selesai). Peserta yang dicentang mendapat sertifikat, dengan komentar opsional. Menghapus centang membatalkan sertifikatnya.
6. **Sertifikat** dibuka di `/sertifikat/#...` dan bisa diunduh sebagai PDF (dibuat di browser). Isinya disalin saat terbit. **Profil publik** di `/profil/#...` menampilkan sertifikat pemiliknya, kecuali yang disembunyikan.
7. **Testimoni** ditulis peserta yang hadir di Kelas saya > Riwayat: satu untuk kelas, satu untuk pengajar, keduanya opsional dan disetujui sendiri-sendiri di tab Admin. Yang untuk kelas tampil di beranda dan halaman kelas; yang untuk pengajar tampil di profil pengajar.
8. **Halaman tiap training** ada di `/kelas/<slug>/`, dibuat saat build dari database dan dibangun ulang tiap jam oleh GitHub Actions. Training yang baru terbit langsung bisa dibuka lewat `404.astro`; pratinjau tautannya menyusul setelah build berikutnya. Slug tidak berubah saat judul diubah.
9. **Product Owner** dipilih admin untuk tiap training, dari orang yang sudah pernah masuk. Ia bisa mengubah judul, deskripsi, durasi, dan banner di Mengajar > Training saya. Deskripsi disimpan sebagai HTML sederhana; hanya tag yang dikenal `rich-text.ts` yang tampil. Video tidak bisa diunggah dari editor: taruh `nama.mp4` dan `nama.jpg` di `public/video`, lalu tulis `<video src="/video/nama.mp4"></video>` di deskripsinya. Editornya (Tiptap, `rich-editor.ts`) baru dimuat saat formulirnya dibuka, dan gambarnya disimpan di bucket `banners`. Sertifikat memuat tiga nama: Harindra (`HEAD_SIGNER` di `certificate.ts`), Product Owner, dan pengajar; atau dua kalau Product Owner juga pengajarnya.

### Harga diskon

Admin bisa mengisi harga diskon tiap training, dengan atau tanpa waktu berakhir. Selama berlaku, harga normal tampil dicoret dan pesanan baru memakai harga diskon (`price.ts`, dan `price_now` di database). Lynk.id tidak ikut berubah sendiri: pasang harga dan waktu yang sama di Flash Sale produknya.

### Pembayaran Lynk.id

Lynk.id tidak punya API untuk membuat produk, jadi produk dibuat manual di dasbor Lynk.id, satu produk per training. Isi training dengan tautan **checkout** produknya. Tombol bayar menambahkan `utm_source=padepokanagile&utm_content=<id pesanan>`, dan webhook `payment.received` mengembalikannya di `items[].utm_params` ([dokumentasi](https://api.lynk.id/docs)). Harga produk harus minimal sama dengan nilai pesanan, atau harga yang sedang berlaku kalau itu lebih rendah. Pembayaran tanpa id pesanan dicocokkan lewat **judul produk** dan **email pembeli**. Yang tidak cocok muncul di tab Admin dan bisa dilunasi manual.

Akun Lynk.id hanya punya satu URL webhook, dan akun ini juga dipakai papan.web.app. Webhook ini menerima semuanya, lalu meneruskan kiriman yang tidak membawa `utm_source=padepokanagile` ke webhook Papan. `LYNK_MERCHANT_KEY` di kedua proyek harus sama.

Webhook memeriksa `X-Lynk-Signature-V2` (HMAC atas timestamp dan body mentah) dan menolak kiriman yang lebih tua dari 5 menit.

Di lokal, tombol "Simulasikan pembayaran" mengirim webhook bertanda tangan ke `POST /lynk-webhook`, jalur yang sama dengan webhook asli. Kunci tanda tangan: `LYNK_MERCHANT_KEY` (bawaan `kunci-lokal`).

## Supabase

Situs yang terbit memakai proyek Supabase `padepokan-agile`. Di lokal, isi `.env` (lihat `.env.example`) untuk memakai proyek yang sama, atau kosongkan untuk memakai backend lokal.

- `supabase/migrations/`: skema dan aturan akses (RLS). Semuanya sudah dijalankan di proyek itu.
- `supabase/functions/lynk-webhook/`: penerima webhook Lynk.id. Butuh secret `LYNK_MERCHANT_KEY`.
- `src/training/supabase.ts`: panggilan Supabase dari halaman kelas, termasuk Google login.

Menjadikan seseorang admin (setelah ia masuk sekali), lewat SQL editor:

```sql
update profiles set is_admin = true where id = (select id from auth.users where email = '...');
```
