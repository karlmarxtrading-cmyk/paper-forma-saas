# Perjalanan akun, Studio dan bukti deployment

Dari root aplikasi Laravel, pasang dependensi dari ketiga lockfile, bangun frontend dan Studio lalu jalankan `php tools/catalog-public-studio.php`. Pengujian browser memerlukan Node yang diminta proyek, Python 3.11+, PHP dengan SQLite, OpenSSL, dan Chrome/Chromium yang dapat dibuka Puppeteer.

## Pengujian lokal dari browser

```bash
PF_CHROME=/path/ke/chrome python tools/qualification/rc17/local-journey.py --output /tmp/paperforma-journey
PF_CHROME=/path/ke/chrome python tools/qualification/rc17/local-journey.py --output /tmp/paperforma-journey --mode no-db
python tools/qualification/rc17/test_g8.py
```

Runner membuat SQLite dan sertifikat TLS khusus pengujian di direktori sementara. Laravel dilayani melalui ingress loopback yang menimpa header proxy. Dua proses terpisah menguji adapter lawas nonaktif dan aktif. Pengguna dari formulir registrasi baru dibuat dengan alamat sintetis; pengguna lain disiapkan dalam database sementara untuk menguji akun terverifikasi yang sudah memiliki Premium. Proses menghapus database sementara sesudah pengujian. Hak akses, kata sandi dan alamat pelanggan tidak digunakan. Mailer lokal memakai driver array. Pengujian ini mengukur alur aplikasi; pengiriman ke kotak surat diuji secara terpisah.

Baca `disabled/journey.json` dan `enabled/journey.json`, serta screenshot, `http-assets.json` dan kedua ekspor yang tersimpan di sebelahnya. Status FAIL menyertakan langkah terakhir yang berhasil. Run mencakup pemeriksaan CSRF dari browser nyata, penolakan admin untuk akun biasa terverifikasi, opsi bahasa, login salah, logout, login ulang, data lokal, ekspor, dan impor pada profil baru.

## Sesudah deployment staging yang disetujui

Pastikan dashboard Laravel Cloud menampilkan aplikasi **paperforma-saas**, environment **paperforma-staging**, deployment aktif dan commit yang disetujui. Salin pengamatan asli yang sudah disunting untuk menghilangkan informasi pribadi/rahasia ke `<bukti>/deployment/control-plane-observation.txt`. Pengamatan ini harus menampilkan nama aplikasi dan environment, ID deployment, SHA commit lengkap, dan URL yang disajikan. Simpan `control-plane.json` di sebelahnya berisi `application`, `environment`, `origin`, `commit`, `deploymentId`, `status`, `completedAt` (ISO 8601 beserta offset), dan SHA-256 berkas pengamatan di `observationSha256`. Periksa dokumen asal melalui dashboard berautentikasi. Hash mengikat salinan bukti yang dipakai saat pengukuran.

Untuk staging, pastikan Mailpit aktif dan gunakan alamat sintetis baru berakhiran `@paperforma.invalid` sesuai pembatasan domain sandbox. Runner loopback membuat alamat `@example.test` sendiri pada mailer array. Nomor deployment Laravel Cloud, misalnya `11`, dapat direkam di `deploymentId` sebagai angka atau string. Alur berikut mendaftarkan satu akun sintetis dan menjalankan perjalanan pengguna. Jalankan hanya setelah mendapatkan otorisasi untuk deployment tersebut dan uji akun di staging. Browser menggunakan validasi TLS normal.

```bash
APP_URL=https://ai-to-pdf.laravel.cloud \
PF_SMOKE_SCOPE=approved-staging \
PF_SMOKE_SYNTHETIC_EMAIL="$ALAMAT_UJI_BARU" \
PF_APPROVED_COMMIT="$SHA_COMMIT_DISETUJUI" \
PF_DEPLOYMENT_ID="$ID_DEPLOYMENT" \
PF_CHROME="$CHROME_BIN" \
PF_JOURNEY_OUTPUT="$BUKTI/deployment" \
node tools/qualification/rc17/journey.mjs
```

Simpan `offline/results.json` dari run recovery pada build ini. Untuk menghasilkan `retained-http.json` pada data terisolasi gunakan `python tools/qualification/rc17/retained-release.py --prior /path/studio-source-rilis-sebelumnya --out "$BUKTI/retained-http.json"`. Jalankan verifier dari root aplikasi.

```bash
python tools/qualification/rc17/g8_evidence.py \
  --app . --offline "$BUKTI/offline/results.json" --retained "$BUKTI/retained-http.json" \
  --deployment "$BUKTI/deployment" --commit "$SHA_COMMIT_DISETUJUI"
```

Verifier mencocokkan catatan Cloud dengan commit target yang diberikan dari luar berkas bukti, waktu, origin, versi dan source/dist. Verifier membaca ulang byte pada katalog HTTP lokal, checksum respons target, screenshot, HTML dan `.pfproj`, serta memeriksa rangkaian kunjungan, pemulihan dan rollback. Pengujian kontrak positif/negatif menggunakan fixture sintetis dan memiliki laporan terpisah dari bukti produk. Keluaran PASS dari verifier ini berlaku untuk G8 pada target yang diperiksa.
