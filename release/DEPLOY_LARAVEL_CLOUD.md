# Instalasi di GitHub kosong dan Laravel Cloud

1. Verifikasi SHA-256 ZIP dari penyerahan, ekstrak, lalu jalankan `sha256sum -c SHA256SUMS` dari direktori yang berisi `artisan`. Di PowerShell gunakan `Get-FileHash -Algorithm SHA256` untuk arsip.
2. Inisialisasi checkout untuk repositori GitHub kosong milik Anda. Masukkan isi folder hasil ekstraksi beserta dotfiles seperti `.github` dan `.env.example`. Berkas build Studio masuk daftar ignore mesin dokumen, sehingga perlu langkah eksplisit berikut untuk unggahan Git.

   ```sh
   git init -b main
   # Gunakan hanya dari ekstraksi baru sesudah pemeriksaan semua checksum.
   python -c "import pathlib,sys;sys.stdout.buffer.write(bytes(0).join(line[66:].encode() for line in pathlib.Path('SHA256SUMS').read_text().splitlines())+bytes(0))" | git --literal-pathspecs add -f --pathspec-from-file=- --pathspec-file-nul
   git add -f SHA256SUMS
   git status --short
   git commit -m "PaperForma RC17 DYNANCA contract candidate"
   ```

3. Hubungkan repositori dan branch yang telah ditinjau ke environment staging Laravel Cloud. Gunakan satu aplikasi PHP dan MySQL 8.4 terisolasi. Pilih document root `public`. Pastikan private/dist, studio-source, database dan release berada di luar web root. Pakai URL HTTPS **aktual** dari environment sebagai `APP_URL`; semua akses Studio menggunakan origin ini. Biarkan `PAPERFORMA_STUDIO_ORIGIN` kosong serta flag adapter lama bernilai false.
4. Tetapkan `APP_ENV=staging`, `APP_DEBUG=false`, kunci enkripsi stabil, database sesi dan queue, cache bersama, SMTP sandbox dan cookie Secure/HttpOnly dengan cakupan host saja. Periksa template `.env.staging.example` dan aturan reverse proxy. Akses terlarang harus tetap terlarang pada host alternatif. Bypass cache CDN untuk `/studio/*`, `/workspace/*`, `/launch`, akun, admin dan pesanan. Jangan memasang alias static files untuk Studio.
5. Gunakan `bash deploy/build.sh` saat build dan `bash deploy/release.sh` sebagai deploy command. Jalankan worker database dan scheduler Laravel. Sebelum migrasi ambil backup, uji restore pada database terpisah dan pastikan resource serta biaya mendapat persetujuan. Pastikan head Git, checksum build dan deployment ID cocok.
6. Pertahankan `PAPERFORMA_CHECKOUT_ENABLED=false`, `PAPERFORMA_REVIEW_ENABLED=false`, `PAPERFORMA_BUSINESS_APPROVED=false` untuk pemasangan awal. Persetujuan operator atas mutasi diperlukan untuk setiap pembayaran. Uji simulasi memakai akun dan data bank sintetis di lingkungan terisolasi. Pengesahan model usaha, biaya, pajak, refund, privasi, SLA, rekening dan penerimaan risiko PDF terdokumentasi sebelum pembukaan berbayar.
7. Di console interaktif environment, jalankan perintah Owner berikut. Masukkan sandi saat diminta. Untuk mempromosikan akun yang sudah ada, periksa identitas dengan sengaja dan tambahkan `--promote-existing`. Akun tetap perlu memverifikasi email serta menyiapkan MFA untuk membuka panel.

   ```sh
   php artisan paperforma:owner --email="EMAIL_ANDA" --name="Owner PaperForma" --expected-environment=staging
   php artisan paperforma:health --json
   php artisan paperforma:reconcile --json
   ```

8. Pada staging verifikasi login, deny aset untuk tamu/Free, pembayaran sintetis, suspend/unsuspend, rollback, SMTP sandbox, queue, scheduler, restore serta vendor PDF/OS yang dijanjikan. Catat commit, deployment ID, hostname, run ID dan hasil nyata. Lihat matriks sebelum mengubah keputusan rilis.

Dokumentasi platform: [environment](https://laravel.com/cloud/docs/environments), [deployment](https://laravel.com/cloud/docs/deployments), [perintah](https://laravel.com/cloud/docs/commands).
