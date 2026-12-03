# Pengujian kandidat

Linux, PHP 8.4, Composer 2, Node 24.22.3, npm 11, SQLite dan MySQL 8.4.13. Browser headless aktual HeadlessChrome/158.0.8127.0 dan firefox/153.8.0. Run Chrome `8e9d0ca8-c590-45b6-bd3d-57a5d76c44fa`, Firefox `766fad2b-d9d1-4d65-ac15-d534d538a967`. Portal runtime `8bb5306b254028dc1a90d93051d2bb3a8106e0ca37fd41a0204a92ff54a0dd6d`, Studio source `39e87c2248ee283095fc8db419ee49ff18cad77fe6d5ec4c01e5f3175ab9fdb5`, dist `470077dacff6709c737df08c22ba504d85f9d71b7e3c2df7a5c1b1421d2418b7`. Ekstraksi bersih, build ulang dan log tersimpan di `evidence/build`. Setiap file aplikasi dapat diperiksa melalui `SOURCE_FILES.sha256`.

| Lingkup | Hasil dan bukti |
|---|---|
| PHP | 332 tes / 2961 asersi pada SQLite. Suite yang sama pada MySQL, lihat JUnit. Pint lulus dan PHPStan tanpa temuan. |
| JavaScript | 715 tes Vitest di 96 berkas, 14 tes skrip Studio, 65 tes acceptance, 11 tes JS portal dan pemeriksaan TypeScript. |
| Integritas build | Composer install dari direktori tanpa vendor, dua npm ci dari lockfile, rebuild Vite, verifikasi portal/dist dan katalog, checksum sesudah rebuild. |
| Akun dan staf | Daftar, salah sandi, masuk ulang, Free, verifikasi, Owner dengan MFA, simulasi order/claim/settlement, Premium, menulis, preview, autosave, ekspor dan restore, suspend, unsuspend serta hard delete. `evidence/browser`. |
| Keutuhan dokumen | Tujuh dokumen dicetak masing-masing pada dua engine browser, ditambah uji memori; 16 emoji diuji per baris. ZIP .pfproj dibuka dan isi Markdown dibandingkan. `evidence/pdf`, `evidence/storage`. |
| Perangkat dan layar | Firefox 400%/320 CSS px mengetik. Profil Chromium seluler ditutup dan dimulai ulang, disertai impor di profil baru. Tangkapan layar, pengukuran ID/EN dan tema, serta reflow admin. |
| SMTP dan queue | Pengiriman SMTP ke mailbox sintetis lokal, link reset/verifikasi, retry, restart worker, replay, MFA bootstrap. Tidak ada provider surat eksternal atau bank yang dihubungi oleh fixture. |
| MySQL dan pemulihan | 20 pasang perpanjangan dan 100 replay, benturan referensi settlement, pencabutan hak actor, dua Owner serentak. Backup 19 tabel dipulihkan ke database terpisah dengan rekonsiliasi dan fingerprint yang sama. Kode input sebelumnya membuka akun/pesanan dengan grant SELECT-only. Manual maintenance tertutup lalu dibuka kembali tanpa perubahan data sintetis. |
| Gateway dan offline | Akses langsung tamu, status sesi, logout/expiry, Worker lama, cache berbeda dan proyek tersimpan. Putus DB lokal menghasilkan respons error privat; homepage tersedia. Migrasi .pfproj antarport TLS melalui akun Premium dikonfirmasi. |
| Pemeriksaan paket | Verifier ZIP asli, CRC, path, duplikasi, anggota terlarang dan manifest seluruh berkas. Hash ZIP penuh berada di pesan penyerahan agar tidak bersifat sirkular. |

## Perintah yang dapat diulang

```sh
composer install
npm ci && npm run build
(cd studio-source && npm ci && npm run build && npm test && npm run test:acceptance && npm run typecheck)
php tools/catalog-public-studio.php --check
vendor/bin/phpunit
vendor/bin/pint --test
vendor/bin/phpstan analyse --memory-limit=1G
node --test tests/js/*.test.mjs
python tools/run_disposable_mysql.py --runtime-dir /path/to/mysql-runtime --suite all --runs 20 --prior-source /path/to/INPUT_RC17.zip
python tools/qualification/rc17/local-journey.py --mode staff --output /tmp/pf-chrome
PF_JOURNEY_BROWSER=firefox PF_PRIOR_JOURNEY=/tmp/pf-chrome/staff python tools/qualification/rc17/local-journey.py --mode disabled --output /tmp/pf-firefox
python tools/qualification/rc17/local-journey.py --mode no-db --output /tmp/pf-outage
node tools/qualification/contract/worker-upgrade.mjs /tmp/pf-worker
python tools/qualification/contract/migration-restore.py /tmp/pf-migration.json
(cd studio-source && npm run build:qa && npm run test:pdf)
```

Tetapkan PF_CHROME dan PF_FIREFOX ke executable lokal. Pengujian PDF memakai Poppler, Python/pypdf dan utilitas yang dijelaskan pada pengujinya. Jalankan suite basis data hanya dengan fixture pengujian. Perintah dan hasil G09 berada dalam PERFORMANCE_REPORT.md. Gerbang eksternal tercantum di RELEASE_STATUS.md.

## Percobaan gagal dan batas hasil

- Pada integrasi awal, 81 dari 326 tes lama gagal. Sebagian mengharapkan Studio publik, dan fixture lain menemukan regresi kompatibilitas snapshot v1. Keduanya diperbaiki dengan mempertahankan coverage legacy dan menambahkan penolakan akses privat.
- Pembandingan G09 pertama gagal pada p95 pratinjau kecil. Raw data sebelum dan sesudah optimasi disertakan.
- Runner balapan MySQL terdahulu menerima exit 0 walau bootstrap CSRF gagal (419). Runner sekarang memulai dari formulir login, memeriksa record hasil akhir dan jumlah kasus, serta mengembalikan nonzero pada exception.
- Dalam satu rehearsal, pembacaan fingerprint berbarengan dengan penulisan dist gagal. Uji storage diulang setelah build selesai. Satu pemeriksaan dokumentasi juga mendeteksi enam perubahan panduan selama kualifikasi. Source final dibekukan dan diekstrak lagi sebelum pengujian build definitif.
- Percobaan navigasi keluar dari tab yang memegang draf belum disimpan berhenti pada proteksi browser. Pengujian baru menjaga tab tersebut tetap terbuka dan memeriksa penolakan di tab kedua. Satu pengulangan Firefox sempat timeout 16 detik saat kembali ke homepage lokal. Lihat `evidence/browser/firefox-timeout.json` serta run lanjutan untuk cakupan yang berhasil. Penyebab timeout intermiten belum dipastikan.
- Tes penjaga mode standalone RC15 di Linux masih mengharapkan pencegahan F12 dan seleksi di editor/canvas. Hasil asli FAIL di `evidence/historical/standalone-ig`. Shell Laravel memakai kontrak DYNANCA: guard konten bekerja dan editor mempertahankan clipboard, IME, seleksi, undo/redo serta print. Uji jalur pemakaian aktual terdapat di `studioInteraction` pada JSON browser; perbedaan profil dicatat.
- Microsoft Print to PDF tetap FAIL pada bukti Windows terbaru yang tersedia. Dua PDF vektor berisi nol karakter dapat diekstrak. Uji Windows dan Safari/iOS untuk hash final belum berjalan. Pengujian Save to PDF browser dan simulasi viewport mobile dilaporkan tersendiri.

Register percobaan integrasi yang dipertahankan, termasuk run Firefox yang timeout, ada di `evidence/iterations.json`. Temuan pemindaian paket berisi satu penanda versi fixture, 66 kecocokan pola pada hash source sebelum/sesudah uji MySQL, dan satu ID commit Git pada register temuan. Setiap hash tersebut dibandingkan kembali dengan isi berkas yang ditunjuk. Lihat `evidence/scans/delivery-review.json`.
