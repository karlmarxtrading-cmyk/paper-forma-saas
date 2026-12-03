## RC17 DYNANCA · 3 Desember 2026

Studio dan resource editor memerlukan Premium aktif di origin Laravel. Suspend mencabut grant aktif dan terjadwal. Panel staf mendukung pembuatan akun, rotasi sandi, keputusan atas hak, kompensasi dan penghapusan dengan retensi ledger. Keputusan pada kandidat ini ada di [release/RELEASE_STATUS.md](release/RELEASE_STATUS.md).

## Riwayat kandidat masukan 3.0.0-rc.17 · 3 Desember 2026

- Portal menyediakan daftar dan login email/kata sandi, dasbor serta akun dasar sebelum verifikasi, dan tautan Studio publik yang sama untuk pengunjung, pengguna biasa serta Premium. Pengaturan sensitif dan admin tetap memerlukan pemeriksaan server.
- Pemulihan kata sandi, pengiriman ulang verifikasi dan onboarding owner memberikan status sesuai tindakan dan hasil pengiriman. Akun lama dapat memakai pemulihan yang sudah tersedia.
- Katalog HTTP mengikat setiap berkas Studio dengan distribusi yang dibangun. Pemeriksaan deployment mendukung Studio pada origin portal serta konfigurasi historis ketika adapter privat diaktifkan.
- Perubahan editor menargetkan tab Sumber pada zoom tinggi, penyimpanan seluler dan keluaran cetak dengan emoji gabungan. Hasil per browser, jalur cetak dan kandidat tercantum di matriks penyerahan.

## RC15 · integrasi homepage ID/EN, 2 Desember 2026

- Homepage Blade menyajikan dua bahasa sejak respons pertama, media dari Studio, contoh unduhan dan CTA sesuai status akun.
- Fixture browser memeriksa koneksi SQLite sebelum migrasi. Tambahan regresi mencakup isolasi cache, batas percobaan penghapusan akun dan tautan verifikasi email.
- Pemeriksaan worker historis memerlukan distribusi asal yang sesuai manifest. Ikon portal mengikuti identitas PaperForma.
- Kontrak asli 103 kasus, 14 gerbang dan register 30 temuan ditelusuri kembali.

# Aktivasi staging portal dan SMTP internal — 2026-12-02

- Menambahkan profil deployment khusus `portal-only-staging` agar portal, akun, database dan antrean dapat diuji menggunakan alamat HTTPS Cloud sebelum domain studio tersedia. Profil ini wajib memakai APP_ENV staging dan menutup checkout, review serta semua sakelar studio.
- Mempertahankan preflight rilis lengkap, script release asli, seluruh 186 berkas distribusi, aset portal dan kedua lockfile tanpa perubahan. Syarat dua origin tetap dilaporkan DEFERRED; profil staging tidak menghasilkan GO produksi.
- Menambahkan installer Mailpit v1.34.1 dengan SHA-256 arsip/binary yang dipatok dan launcher SMTP/API privat loopback. Penerima terbatas pada alamat sintetis @paperforma.invalid; tidak ada layanan email berbayar atau route inbox publik.
- Izin resource staging sudah diberikan. MySQL 8.4 terhubung, scheduler dan dua proses pada App cluster yang sama sudah tersimpan. Bukti deployment dan runtime Cloud dilaporkan terpisah sesudah eksekusi; konfigurasi saja bukan bukti kelulusan.
- Profil tambahan lulus 40 tes/202 assertion; integrasi Mailpit lokal lulus 25 pemeriksaan termasuk 10 job antrean nyata. Hasil ini tidak menggantikan kontrak 103 kasus dan 14 gerbang penuh.

## Riwayat sebelum persetujuan aktivasi

# Penyesuaian portal dan staging Cloud — 2026-12-02

- Mewajibkan token CSRF pada mutasi portal, termasuk request dengan Fetch Metadata `same-origin`. Middleware mewarisi validasi token dan cookie XSRF Laravel; hanya jalur pintas origin yang dinonaktifkan.
- Mempertahankan middleware global pertukaran tiket studio, seluruh 186 berkas distribusi, aset portal terbangun dan kedua lockfile. Tidak ada perubahan pada editor, render, paginasi, PDF/HTML, proyek atau service worker.
- Memperbaiki panduan Laravel Cloud agar cache konfigurasi/rute/view dibuat pada fase build yang dipertahankan ke image aplikasi. Push-to-deploy staging dimatikan selama kualifikasi.
- Aplikasi `paperforma-saas` dan environment `paperforma-staging` sudah dibuat serta dikonfigurasi di organisasi Malvin Gandi, region Singapura. Belum ada deployment atau resource database/worker yang aktif. Aktivasi berbayar tetap menunggu izin biaya.
- Bukti HTTP dan browser tambahan serta batas cakupannya disimpan dalam paket pendamping. Tidak ada klaim 103/103 atau GO produksi.

## Kandidat sebelumnya

# Revisi SaaS — 2026-12-02

- Mempertahankan 186 berkas distribusi input dan memverifikasi 9.020 anggota arsip RC15 asli; mereproduksi dua turunan worker staging tanpa mengedit core.
- Membentuk lockfile Composer/npm yang sah; menyiapkan build dari lockfile, produksi no-dev, verifier PHP, CI dengan action/image pinned, dan pemisahan fase build/deploy.
- Menutup race otorisasi approval, kehilangan periode renewal, pengulangan settlement, serta menambahkan sakelar review dan rekonsiliasi baca-saja.
- Memperkuat pencabutan sesi/kredensial, generasi verifikasi email, kerahasiaan input Livewire, MFA, WebAuthn dan respons pemulihan password.
- Memisahkan aset portal pada `/portal/`, memperbaiki host/proxy/CSP dan pengalihan passkey, serta mempertahankan dokumen saat reautentikasi.
- Menetapkan timeout/backoff antrean, menguji SMTP gagal/pulih dan worker crash, menambahkan health/preflight, dan membuktikan restore ke database terpisah.
- Menyamakan validasi versi ketentuan pada checkout dan preflight; menolak nilai boolean, angka dan array. Menambahkan pengujian batas order, snapshot harga/rekening, keputusan admin, dan renewal UTC.
- Menambahkan identitas pesan pembayaran yang tetap sama saat retry; menguji approval nyata, kegagalan SMTP, penghentian worker setelah SMTP menerima pesan, failed-job recovery, dan ledger yang tetap utuh.
- Memperbaiki kontras, label kontrol, lebar formulir admin pada ponsel, fokus keyboard dan sidebar portal. Mempertahankan seluruh berkas studio pada perbaikan UI ini.
- Mengganti petunjuk runtime lama dengan panduan Cloud yang dapat dijalankan. Kelulusan deployment publik dan kebijakan offline tidak dikarang.

## Riwayat input

# Perubahan sejak RC15 Email Queue

- GET /launch sekarang menyediakan formulir POST dengan CSRF untuk pelanggan Premium aktif jika adapter diizinkan. GET tidak menerbitkan tiket. Saat adapter tertutup, pelanggan aktif tetap mendapat 503. POST memeriksa kembali hak akses.
- Checkout dan akses studio mensyaratkan flag boolean true secara eksplisit. Form checkout mengikuti pemeriksaan persyaratan yang sama dengan controller.
- Langkah kualifikasi menolak lock yang hilang atau kosong sebelum install. Verifikasi schema uji dilakukan sebelum migration. Tahapan Pint dan Larastan telah dimasukkan sebelum PHPUnit. Eksekusi backend masih terblokir.
- Pengukuran Chromium statis berpasangan dan bukti hash raster PDF ditambahkan. Tidak ada perubahan file mesin dokumen atau worker pada revisi ini.
