# PaperForma SaaS RC17

PaperForma mengolah naskah Markdown, matematika, diagram dan tabel di browser. Homepage Indonesia–Inggris memuat contoh dan video yang dapat dibuka semua orang. Pengunjung dapat membuat akun Free dengan email dan kata sandi. Dasbor dasar langsung tersedia. Laravel memeriksa Premium saat membuka Studio di `/workspace/premium`. Aset statis dalam katalog, termasuk font, Worker dan halaman cetak, tersedia untuk umum.

**Arsip pengujian RC17** (periksa hasil CI dan bukti native pada commit yang akan dirilis) · [keputusan](release/RELEASE_STATUS.md), [matriks 82 pengujian](release/ACCEPTANCE.csv), [register 24 perbaikan](release/FINDINGS.csv), [hasil pengujian](release/TEST_RESULTS.md).

## Mengunggah ke GitHub kosong

Ekstrak ZIP, buka direktori yang langsung memuat `artisan`, lalu commit isinya beserta dotfiles dan build sesuai langkah [deployment](release/DEPLOY_LARAVEL_CLOUD.md). GitHub tidak mengekstrak ZIP yang diunggah sebagai satu berkas.

## Menjalankan proyek

Gunakan PHP 8.4, Composer 2, Node 24.22.3 dan npm 11 sesuai lockfile. Dari folder yang memuat `artisan`, siapkan database pengembangan khusus. Contoh berikut memakai SQLite untuk pengembangan.

```sh
cp .env.example .env
composer install
php artisan key:generate
touch database/database.sqlite
php artisan migrate
npm ci && npm run build
(cd studio-source && npm ci && npm run build)
php tools/catalog-public-studio.php
php artisan serve
```

Jalankan pembuatan kunci hanya untuk instalasi lokal baru. Konfigurasi Cloud memakai MySQL, domain HTTPS dan kunci yang dikelola melalui environment. Hanya direktori `public/` yang menjadi web root. Bangun ulang kedua aplikasi dari lockfile. Jalankan `php tools/catalog-public-studio.php --check` dan `php tools/verify_core.php` untuk memeriksa hasilnya.

## Akun dan dokumen

- User mengelola akun, pesanan, bukti klaim dan proyek lokal. Premium berlaku 370 hari sejak persetujuan atau akhir periode yang masih aktif. Klaim transfer menunggu pemeriksaan mutasi oleh staf lain.
- Admin membuat dan mengelola User biasa. Owner juga mengatur staf dan kompensasi. Masuk melalui `/login` lalu buka `/admin`. Verifikasi email dan MFA tersedia. Pendaftaran MFA opsional. Sesi, peran dan status akun tetap diperiksa. Hak staf sendiri tidak memberikan Premium.
- Di **Pengguna**, pilih **Tindakan → Ubah peran** untuk memberi atau mencabut peran Admin. Riwayat keputusan Owner tersedia melalui audit. Untuk membuka Studio sendiri, Owner dapat memilih **Beri Premium manual (370 hari)** pada baris akunnya, mengisi alasan dan mengonfirmasi. Buka **Akun → Buka Studio**. Permintaan pembayaran sendiri tetap harus diperiksa staf lain.
- Studio memakai sesi Laravel pada hostname portal. Klik **Buka Studio** dari akun Premium. Proyek dan ekspor tetap di perangkat. Simpan salinan `.pfproj` sebelum pindah profil, browser, origin atau perubahan APP_KEY. Penyimpanan otomatis baru terpisah per akun. Proyek lama tanpa identitas akun tetap berada di profil lama dan dapat dibuka sebagai salinan. Gunakan profil peramban terpisah pada perangkat bersama karena penyimpanan lokal tidak terenkripsi per akun.
- Checkout dan pemeriksaan pembayaran ditutup pada konfigurasi bawaan. Pengesahan rekening, biaya, pajak, refund, dukungan dan syarat usaha berada pada pemilik produk.
- Panduan pemilik dan Laravel Cloud tersedia di [deployment](release/DEPLOY_LARAVEL_CLOUD.md). Pemulihan data dan kode tersedia di [rollback](release/ROLLBACK_AND_DATA.md).
