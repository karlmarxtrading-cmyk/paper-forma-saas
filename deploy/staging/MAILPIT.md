# SMTP sandbox untuk staging pada App cluster yang sudah disetujui

## Keputusan dan batasnya

Mailpit **v1.34.1** dapat menjadi penerima SMTP sintetis pada App cluster Laravel Cloud yang sama. Konfigurasi ini tidak membuat cluster, penyimpanan persisten, layanan email, atau langganan baru. Proses tersebut tetap memakai CPU, RAM, dan disk sementara dari cluster **512 MiB** yang sudah ada.

Alat ini ditambahkan di luar mesin dokumen RC15. Status konfigurasi dan pengujian Cloud dicatat dalam laporan aktivasi pendamping; bukti lokal di bawah memiliki lingkup tersendiri. SMTP internal tidak menyediakan domain portal/studio dan tidak membuktikan pengiriman email kepada pelanggan.

Dokumentasi Cloud mengizinkan proses kustom pada App cluster, menjalankannya pada setiap replica, dan menghidupkannya kembali jika berhenti. Untuk satu kotak masuk yang dapat diperiksa secara pasti, gunakan **satu replica App** dan **satu proses Mailpit**. Pertahankan worker antrean `database/default` pada App cluster yang sama. Worker di cluster lain tidak dapat mencapai listener loopback ini. [Cloud: background processes](https://laravel.com/cloud/docs/workers)

## Berkas overlay yang ditinjau

| Berkas yang akan ditambahkan ke aplikasi | Fungsi |
| --- | --- |
| `deploy/staging/install-mailpit.sh` | Mengunduh rilis resmi yang dipatok, memeriksa hash arsip dan binary, lalu memasang binary ke `tools/bin/mailpit` pada image hasil build. |
| `tools/staging/mailpit.php` | CLI staging untuk menjalankan penerima, memasukkan satu email sintetis ke antrean, dan memeriksa tanda terima secara tersanitasi. |
| `tools/bin/.gitignore` | Mencegah binary hasil build masuk ke Git. Binary tetap ada dalam filesystem image setelah build. |

Tidak ada perubahan dependency, migration, core editor, route publik, Nginx, konfigurasi produksi, atau transport mail aplikasi yang tersembunyi dalam overlay. Variabel staging di bawah harus dipasang secara eksplisit.

## Pengaturan Cloud yang konkret

Tambahkan installer setelah build aplikasi dan sebelum perintah cache yang sudah disepakati:

```bash
bash deploy/build.sh
bash deploy/staging/install-mailpit.sh
php artisan config:cache
php artisan route:cache
php artisan view:cache
```

Installer memasang binary ke `/workspace/tools/bin/mailpit` ketika direktori aplikasi Cloud adalah `/workspace`; path sebenarnya dihitung relatif terhadap aplikasi. Binary berada di artefak build, **bukan** di `storage`, `/tmp`, atau direktori publik. Installer mengenali `x86_64`/`amd64` dan `aarch64`/`arm64`, menolak arsitektur lain, dan memerlukan `curl`, `tar`, `sha256sum`, `install`, `mktemp`, serta `uname`. Tidak ada `sudo`, instalasi paket sistem, atau skrip remote yang langsung dieksekusi. [Cloud: build dan filesystem](https://laravel.com/cloud/docs/environments) · [Cloud: base images](https://laravel.com/cloud/docs/base-images)

Tambahkan **Custom process**, satu proses, pada **App cluster yang sudah ada**:

```bash
php tools/staging/mailpit.php serve
```

Gunakan variabel berikut. `MAIL_URL` harus kosong; `MAIL_USERNAME` dan `MAIL_PASSWORD` harus bernilai `null` atau kosong. Jangan menyimpan string literal `"null"` sebagai kredensial melalui mekanisme yang tidak memakai parser Laravel dotenv.

```dotenv
APP_ENV=staging
MAIL_MAILER=smtp
MAIL_SCHEME=smtp
MAIL_URL=
MAIL_HOST=127.0.0.1
MAIL_PORT=1025
MAIL_USERNAME=null
MAIL_PASSWORD=null
MAIL_FROM_ADDRESS=sandbox@paperforma.invalid
MAIL_FROM_NAME="PaperForma staging"
MAIL_TIMEOUT=15
QUEUE_CONNECTION=database
DB_QUEUE=default
DB_QUEUE_RETRY_AFTER=90
```

Pertahankan koneksi DB yang telah dipasang Cloud. Jangan menyalin DSN, password DB, atau `APP_KEY` ke berkas ini. Worker yang sudah dibuat tetap memakai antrean `default`, sleep `1`, tries `5`, timeout `60`, dan max-time `3600`; tidak dibutuhkan worker kedua. `MAIL_EHLO_DOMAIN=paperforma.invalid` boleh ditambahkan jika operator ingin nama EHLO sintetis yang eksplisit, tanpa mengubah URL aplikasi.

Launcher memeriksa konfigurasi efektif Laravel, termasuk cache konfigurasi. Ia menolak selain `APP_ENV=staging`, transport non-SMTP, host/port yang berbeda, URL transport pengganti, kredensial SMTP, dan alamat pengirim yang berbeda dari `sandbox@paperforma.invalid`.

## Batas jaringan dan data

- SMTP hanya mendengarkan pada `127.0.0.1:1025`; HTTP API/UI hanya pada `127.0.0.1:8025`.
- Penerima SMTP harus cocok dengan alamat sintetis `@paperforma.invalid`. Alamat lain ditolak sebelum isi email diterima. Tidak ada pengiriman ke pelanggan.
- Environment Mailpit diganti dengan daftar minimal. Konfigurasi relay, forwarding, webhook, POP3, Prometheus, dan pemindaian layanan eksternal tidak diwariskan. Pemeriksaan versi dan reverse DNS SMTP dimatikan.
- API/UI memakai password acak per start yang disimpan pada berkas lokal `0600` di direktori `0700`; bukan kredensial pelanggan. Host API yang tidak diizinkan ditolak. Tidak ada CORS atau route publik tambahan.
- Jangan menambahkan reverse proxy, tunnel publik, custom domain, atau exposure port untuk UI/API ini. Tidak diperlukan akses browser ke inbox.

Mailpit adalah penerima staging; ia bukan penyedia pengiriman produksi. Ketika produksi memerlukan email pelanggan, gunakan transport yang benar-benar dapat mengirim dan lakukan kualifikasi terpisah. [Mailpit: SMTP](https://mailpit.axllent.org/docs/configuration/smtp/) · [Mailpit: HTTP dan autentikasi](https://mailpit.axllent.org/docs/configuration/http/)

## Pemeriksaan melalui Cloud Commands setelah deployment

Buka **Commands → Open console**, lalu pilih **App cluster** tempat proses Mailpit dan worker berjalan. Pemilihan cluster ini penting: perintah API/CLI Cloud dapat dijalankan pada cluster yang tersedia, sedangkan deploy/post-deploy commands memakai instance sementara yang berbeda. Jangan memakai post-deploy command untuk menyimpulkan bahwa inbox pada App yang hidup dapat diakses. Dokumentasi tidak membuktikan bahwa console tersedia sebelum deployment pertama yang berhasil; ketersediaan instance hidup harus diperiksa pada Cloud. [Cloud: console dan command execution](https://laravel.com/cloud/docs/environments)

Masukkan satu probe:

```bash
php tools/staging/mailpit.php enqueue
```

Keluaran hanya menyatakan email sudah masuk antrean, serta `probe_id` dan `job_id`. Tunggu worker memprosesnya, lalu gunakan kedua ID dari hasil nyata:

```bash
php tools/staging/mailpit.php inspect <probe_id> <job_id>
```

Jangan mengetik tanda `<` dan `>` secara literal; ganti dengan ID hasil enqueue. Keluaran inspect berisi jumlah receipt, jumlah receipt yang cocok, SHA-256 isi sintetis, status job masih tertunda, dan jumlah failed jobs untuk probe itu. Exit `0` berarti sekurangnya satu receipt cocok, job sudah tidak tertunda, dan tidak ada failed job probe tersebut. Exit `2` berarti bukti belum lengkap; misalnya worker belum mengambil job. Exit `1` berarti konfigurasi/API/operasi gagal. Jangan mengulang enqueue hanya karena inspect terlalu cepat; periksa ID yang sama lagi setelah worker mendapat kesempatan.

Receipt diverifikasi terhadap subject unik, satu alamat tujuan sintetis yang tepat, dan marker dalam isi pesan. **Tidak ada isi email, alamat pemulihan akun, signed URL, token, password, DSN, atau exception lengkap yang dicetak.** Jangan mengganti langkah ini dengan `curl` yang menampilkan seluruh pesan karena transkrip Cloud dapat menyimpan hasilnya.

Probe tersebut membuktikan jalur framework `Mailable → database queue → worker → SMTP → inbox` pada instance yang diperiksa. Ia tidak membuktikan seluruh alur registrasi/reset/MFA/pembayaran, ketahanan restart worker, semantik deduplikasi, atau kemampuan mengirim ke penyedia email eksternal. Uji akun sintetis yang lebih lengkap harus menyimpan rahasia dan tautan pemulihan secara privat.

## Penyimpanan dan kapasitas

Mailpit memakai SQLite sementara bawaan. Penghentian normal menghapus mailbox; restart/deploy/redeployment dapat menghilangkan email yang sudah diterima. Antrean Laravel sudah menganggap SMTP sukses setelah receipt diterima, sehingga hilangnya inbox **tidak** memasukkan ulang job itu. Crash atau `SIGKILL` dapat meninggalkan berkas sementara sampai filesystem instance dibuang. Ini bukan arsip email atau penyimpanan audit.

Konfigurasi membatasi pesan ke **1 MB per pesan**, **20 pesan**, usia maksimum **1 jam**, dan paling banyak **5 penerima**. Pruning jumlah/usia bersifat berkala; angka ini bukan kuota disk keras. Kompresi pesan dan HTTP dimatikan. `GOMAXPROCS=1` mengurangi paralelisme dan `GOMEMLIMIT=32MiB` memberi batas lunak heap Go, **bukan batas RSS proses yang keras**. [Mailpit: penyimpanan](https://mailpit.axllent.org/docs/configuration/email-storage/) · [Mailpit: opsi runtime](https://mailpit.axllent.org/docs/configuration/runtime-options/) · [Mailpit: kompresi](https://mailpit.axllent.org/docs/configuration/compression/)

Pada smoke lokal Linux amd64, RSS receiver adalah **22.1 MiB saat idle** dan **25.1 MiB setelah 10 pesan kecil**. Nilai ini tidak menjamin kapasitas Cloud: PHP web, queue worker, scheduler, serta proses lain berbagi RAM **512 MiB**. Pantau penggunaan setelah start tanpa menaikkan ukuran cluster secara otomatis. Cloud menyatakan filesystem bersifat ephemeral dan terpisah per replica, dengan alokasi disk terkait ukuran RAM. Mematikan hibernasi/scale-to-zero dapat menambah waktu komputasi yang ditagih; usulan ini tidak mengubah pengaturan biaya itu. [Cloud: background processes](https://laravel.com/cloud/docs/workers)

## Provenance dan hasil lokal

Rilis resmi yang dipatok: [Mailpit v1.34.1](https://github.com/axllent/mailpit/releases/tag/v1.34.1), diterbitkan **2026-11-30T21:10:33Z**.

| Arsitektur | SHA-256 arsip resmi |
| --- | --- |
| Linux amd64 | `018fb5d931f8d3725ea46839622fcb89ab2440a104186c7f410a74ada04895cc` |
| Linux arm64 | `0561a0dd94fa42836854c10eaadce02d176e8ff0cbfb556243d92ccc5dbf473b` |

Kedua arsip sudah diunduh melalui HTTPS dari GitHub resmi dan hash-nya cocok dengan digest API rilis GitHub. Hash binary hasil ekstraksi juga dipatok dalam installer. Ini membuktikan kesesuaian bytes dengan rilis yang diperiksa; **tidak ada klaim tanda tangan maintainer atau attestation terpisah**. Versi tidak mengikuti `latest` saat build. Binary amd64 dijalankan; arm64 diverifikasi hash saja.

`local-mailpit-result.json` menyimpan **25 pemeriksaan yang lulus**: migrasi DB SQLite disposable, penolakan produksi/host nonloopback, autentikasi API, penolakan Host lain, penghapusan environment relay/webhook, permission kredensial, kedua listener loopback, pembatasan penerima, **10 job nyata** yang dikonsumsi worker Laravel dan menghasilkan receipt, redaksi keluaran, penghapusan mailbox pada exit normal, serta hash source rilis yang tetap sama. `installer-local.log` membuktikan installer amd64 benar-benar mengunduh dan memverifikasi artefak. Percobaan awal yang gagal karena pemakaian method Queueable pada base Mailable disimpan sebagai `attempt-01-local-mailpit-result.json`; kode akhir menggunakan default database/default yang sudah dijaga dan tidak memerlukan kelas job baru.

Preflight source saat ini memerlukan `mail.default=smtp`, host SMTP dan from address terisi, SMTP timeout di bawah `60` detik, serta queue retry_after di atas `60` detik (`app/Services/DeploymentReadiness.php`). Konfigurasi sandbox dapat memenuhi bagian itu. Perintah health tetap secara jujur mengembalikan `smtp_delivery=NOT_PROBED` sampai bukti penerimaan terpisah tersedia. Syarat origin portal/studio pada profil rilis asli tidak dihapus oleh overlay ini.

**Cakupan bukti:** smoke lokal ini tidak mengklaim deployment, migrasi database, proses hidup, atau kualifikasi SMTP Cloud. Periksa laporan aktivasi pendamping untuk hasil eksekusi Cloud aktual dan commit yang digunakan.
