# Persiapan Laravel Cloud

1. Verifikasi SHA commit di GitHub dan catat status pengujian untuk SHA tersebut. SHA256SUMS dan hasil pengujian dalam arsip RC17 hanya berlaku untuk paket asal.
2. Gunakan checkout Git bersih pada SHA yang sudah diuji. Periksa lockfile dan hasil CI. Bangun ulang portal dan Studio melalui `deploy/build.sh` dari sumber yang sama. Biarkan artefak hasil build yang diabaikan Git tetap di luar commit. Periksa katalog dan checksum baru sebelum rilis.

3. Hubungkan repositori dan branch yang telah ditinjau ke environment staging Laravel Cloud. Gunakan satu aplikasi PHP dan MySQL 8.4 terisolasi. Pilih document root `public`. Pastikan studio-source, resources, bootstrap, database dan release berada di luar web root. Pakai URL HTTPS **aktual** dari environment sebagai `APP_URL`; semua akses Studio menggunakan origin ini. Biarkan `PAPERFORMA_STUDIO_ORIGIN` kosong serta flag adapter lama bernilai false.
4. Tetapkan `APP_ENV=staging`, `APP_DEBUG=false`, kunci enkripsi stabil, database sesi dan queue, cache bersama, SMTP sandbox dan cookie Secure/HttpOnly dengan cakupan host saja. Periksa template `.env.staging.example` dan aturan reverse proxy. Akses terlarang harus tetap terlarang pada host alternatif. Bypass cache CDN untuk `/workspace/*`, `/launch`, akun, admin dan pesanan. Sajikan aset publik hanya dari public/studio hasil katalog. Jangan mengekspos studio-source/dist atau menyajikan index.html Studio secara langsung. Arahkan entri Studio ke Laravel. Jangan cache worker lama atau respons sesi.
5. Gunakan `bash deploy/build.sh` saat build dan `bash deploy/release.sh` sebagai deploy command. Jalankan worker database dan scheduler Laravel. Sebelum migrasi ambil backup, uji restore pada database terpisah dan pastikan resource serta biaya mendapat persetujuan. Pastikan head Git, checksum build dan deployment ID cocok.
6. Pertahankan `PAPERFORMA_CHECKOUT_ENABLED=false`, `PAPERFORMA_REVIEW_ENABLED=false`, `PAPERFORMA_BUSINESS_APPROVED=false` untuk pemasangan awal. Persetujuan operator atas mutasi diperlukan untuk setiap pembayaran. Uji simulasi memakai akun dan data bank sintetis di lingkungan terisolasi. Pengesahan model usaha, biaya, pajak, refund, privasi, SLA, rekening dan penerimaan risiko PDF terdokumentasi sebelum pembukaan berbayar.
7. Di console interaktif environment, jalankan perintah Owner berikut. Masukkan sandi saat diminta. Untuk mempromosikan akun yang sudah ada, periksa identitas dengan sengaja dan tambahkan `--promote-existing`. Masuk melalui /login dan buka /admin. MFA opsional. Peran staf tidak memberi Premium otomatis. Untuk akses sendiri gunakan tindakan Premium manual pada baris Owner di Pengguna.

   ```sh
   php artisan paperforma:owner --email="EMAIL_ANDA" --name="Owner PaperForma" --expected-environment=staging
   php artisan paperforma:health --json
   php artisan paperforma:reconcile --json
   ```

8. Pada staging verifikasi login, penolakan shell dan status akses untuk tamu/Free, integritas aset publik, pembayaran sintetis, suspend/unsuspend, rollback, SMTP sandbox, queue, scheduler, restore serta vendor PDF/OS yang dijanjikan. Catat commit, deployment ID, hostname, run ID dan hasil nyata. Lihat matriks sebelum mengubah keputusan rilis.

Dokumentasi platform: [environment](https://laravel.com/cloud/docs/environments), [deployment](https://laravel.com/cloud/docs/deployments), [perintah](https://laravel.com/cloud/docs/commands).
