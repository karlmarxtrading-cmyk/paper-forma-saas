# DYNANCA_SAAS — CONTRACT SAAS

**Kontrak kanonis SaaS sederhana untuk semua website baru**  
**Platform utama:** Laravel + Laravel Cloud  
**Revisi kontrak:** 1.1 · 3 Desember 2026  
**Status:** standar implementasi; bukan bukti aplikasi sudah dideploy.

**Profil data tersedia:** daftar rekening, nominal transfer, dan kontak dukungan **DYNANCA** tercantum lengkap pada §4.1. Profil tersebut digunakan oleh website yang **secara eksplisit mengadopsinya**; bukan perintah untuk langsung membuka pembayaran pada seluruh website.

> **Aturan utama:** bangun **satu aplikasi Laravel, satu database per website, login email dan kata sandi, serta satu sumber keputusan akses di server**. Pertahankan mesin produk yang sudah bekerja. **Anti-inspect wajib diterapkan secara proporsional pada setiap website baru, tetapi bukan pengganti keamanan server.**

## 1. Bentuk SaaS

- **Publik:** beranda, deskripsi produk, contoh hasil/demo yang memang disetujui untuk publik, harga, bantuan, dan kebijakan.
- **Akun gratis:** daftar, masuk, dashboard, status akun, memilih paket, melihat order, dan meminta bantuan.
- **Premium aktif:** menggunakan fitur/mesin berbayar yang tercantum dalam paketnya.
- **Admin:** membuat dan mengelola akun User biasa, menangguhkan/mengaktifkan kembali User, mereset kata sandinya, serta memeriksa dan memutuskan pembayaran sesuai izin; tidak boleh mengubah role atau mengelola akun staf.
- **Owner:** membuat akun User/Admin/Owner, mengelola staf dan pelanggan, menangguhkan/mengaktifkan kembali akun, mencabut Premium, melakukan hard delete sesuai perlindungan, serta mengatur paket dan kebijakan penting. **Premium bukan jabatan**; membeli paket tidak menjadikan pengguna Admin/Owner.

**Default untuk produk berbayar:** pengguna anonim, gratis, menunggu pembayaran, ditangguhkan, atau Premium kedaluwarsa **tidak boleh menggunakan fitur Premium**, termasuk melalui URL langsung, API, aset privat, atau cache publik. Demo hanya memuat materi yang sengaja disediakan sebagai demo. Jika suatu produk memang gratis, ruang lingkup gratisnya harus ditetapkan secara eksplisit—jangan membuka mesin Premium secara tidak sengaja.

## 2. Perjalanan pengguna yang wajib sederhana

```text
Homepage → Daftar / Masuk (email + kata sandi) → Dashboard
    ├── Gratis: lihat paket → buat order → transfer → status menunggu
    │            → Admin verifikasi dana → Premium aktif → Buka Aplikasi
    └── Premium aktif: Buka Aplikasi
Keluar → Masuk kembali dengan akun yang sama
```

- Formulir **Masuk** hanya berisi email, kata sandi, tombol **Masuk**, **Daftar**, dan **Lupa kata sandi**. Nama tampilan boleh ditambahkan saat pendaftaran.
- **Tidak memasang passkey, magic link, social login, SSO, atau “Continue with email”** sebagai alur tambahan tanpa keputusan eksplisit pemilik.
- Setelah daftar/login, pengguna langsung dapat membuka dashboard dasar. Email yang belum terverifikasi boleh diberi pemberitahuan, tetapi **tidak mengunci seluruh dashboard**. Verifikasi diwajibkan pada tindakan sensitif yang ditetapkan, termasuk proses transaksi bila diperlukan.
- Password disimpan sebagai **hash**; gunakan autentikasi, sesi, CSRF, pembatasan percobaan, dan reset password yang aman dari Laravel. Logout mengakhiri sesi; login ulang bekerja.
- Tombol **Buka Aplikasi** harus menuju fitur yang benar-benar dapat diakses sesuai hak. Pengguna yang belum berhak mendapat halaman upgrade/status yang jelas, bukan editor berbayar atau error yang membingungkan.

## 3. Hak akses: keputusan server, bukan tombol browser

- **Tiga hal berbeda:** `role` (`user/admin/owner`), `account_status` (`active/suspended`), dan `entitlement` (izin fitur serta masa berlakunya).
- Registrasi publik **selalu** membuat `user`. Owner pertama dibuat melalui tindakan server tepercaya; hanya Owner yang boleh mengelola jabatan staf. Lindungi Owner aktif terakhir.
- Server memeriksa **sesi → status akun → kepemilikan objek → role/izin → hak produk → waktu berlaku** pada setiap permintaan terlindung.
- Premium berlaku selama `starts_at <= waktu_server < expires_at`; jam browser, `localStorage`, parameter URL, dan tombol tersembunyi **tidak menentukan izin**.
- Panel `/admin` hanya untuk staf berwenang. Tindakan berisiko memakai pemeriksaan tambahan, audit, dan MFA untuk Admin/Owner. Akses uji staf, bila diperlukan, harus berupa izin operasional eksplisit yang tercatat.
- Data, pesanan, dan hasil privat akun A tidak boleh diakses akun B, meskipun ID/URL diketahui.


### 3.1. Hak tindakan Owner dan Admin

| Tindakan panel `/admin` | User | Admin | Owner |
|---|:---:|:---:|:---:|
| Melihat daftar akun, status, Premium, dan audit | — | Ya | Ya |
| Membuat akun **User** baru | — | Ya | Ya |
| Membuat akun **Admin/Owner** baru | — | — | Ya |
| Mengubah role `user/admin/owner` | — | — | Ya |
| Reset kata sandi sementara akun User lain | — | Ya | Ya |
| Reset kata sandi sementara akun staf lain | — | — | Ya |
| Suspend/aktifkan kembali akun User | — | Ya | Ya |
| Suspend/aktifkan kembali akun staf lain | — | — | Ya, dengan perlindungan Owner terakhir |
| **Hard delete akun User** | — | Ya, dengan konfirmasi ketat | Ya, dengan konfirmasi ketat |
| **Hard delete akun staf lain** | — | — | Ya, dengan perlindungan Owner terakhir |
| Menyetujui/menolak/membatalkan permintaan Premium | — | Ya | Ya |
| Mencabut Premium aktif secara terpisah dari Suspend | — | — | Ya, alasan wajib |
| Mengubah atau menghapus catatan audit lewat panel | — | — | — |

**Batas kewenangan:** Admin tidak dapat menaikkan dirinya menjadi Owner, mengubah role, atau mengelola akun staf. Owner tidak boleh melakukan Suspend/Hard delete terhadap dirinya sendiri dan tidak boleh menangguhkan, menurunkan, atau menghapus **Owner aktif terakhir**. Seluruh pemeriksaan dijalankan kembali oleh layanan server di dalam transaksi, bukan hanya dengan menyembunyikan tombol.

### 3.2. UI/UX panel pengelola yang wajib sederhana

Gunakan **satu panel `/admin` untuk Admin dan Owner**, bukan panel terpisah untuk tiap jabatan. Susunan minimum:

- **Ringkasan:** jumlah akun aktif/suspended, Premium aktif, dan permintaan Premium menunggu keputusan.
- **Users:** tabel pencarian email/nama pengguna; filter Role, Status, Premium; kolom email, role, status, akses efektif (Free/Premium), akhir Premium, dan tanggal aktivitas. Tombol **Buat akun** terlihat di atas tabel. Aksi tiap baris berada dalam menu yang jelas: **Approve Premium**, **Reset password**, **Suspend/Unsuspend**, **Ubah role** (Owner), dan **Hard delete**.
- **Antrean Premium:** ID order/permintaan, pelanggan, metode, nominal/mata uang, snapshot order, status, tanggal, serta aksi **Setujui / Tolak / Minta klarifikasi**. Persetujuan mewajibkan pencocokan dana bank yang nyata.
- **Riwayat Premium:** awal, akhir, status granted/revoked/expired, sumber hak, dan petugas pemberi. Aksi **Cabut Premium** hanya bagi Owner dengan alasan.
- **Audit:** catatan siapa melakukan apa, kepada akun mana, kapan, dan alasannya; hanya dapat dibaca melalui panel.

Aksi berisiko menggunakan modal yang menerangkan akibat, alasan wajib, dan konfirmasi yang eksplisit. Berikan feedback sukses/gagal yang akurat; bentuk desktop/ponsel tetap dapat dibaca dan dioperasikan dengan keyboard. **Jangan menambahkan login kedua atau fitur autentikasi yang tidak diminta hanya untuk membuka panel.** MFA tetap diwajibkan bagi staf sesuai kebijakan keamanan.

**Membuat akun:** formulir meminta email, nama tampilan/username bila produk memakainya, dan role sesuai izin. Role default `user`. Server menolak identitas duplikat, membuat password sementara acak, menyimpan hanya hash, menampilkan rahasia **sekali** melalui antarmuka aman, dan mewajibkan pergantian saat login pertama. Jika password sementara hilang, buat reset baru; jangan tampilkan ulang nilai lama. Pembuatan akun lewat panel tidak sama dengan pendaftaran publik: pengguna baru dari pendaftaran publik selalu `user`.

### 3.3. Kontrak Suspend: Premium menjadi Free

**Aturan wajib untuk seluruh website berbayar yang mengadopsi kontrak ini:** saat Admin/Owner melakukan **Suspend** pada akun yang boleh mereka kelola, **akses Premium dicabut dan hak produk efektif berubah menjadi `Free`**, sementara `account_status` menjadi `suspended`. Ini **dua perubahan berbeda**: `suspended` adalah keadaan akun; `Free` adalah tingkat akses produk. Akun Suspended tetap tidak boleh login atau memakai fitur Free yang memerlukan akun sampai diaktifkan kembali.

1. Tampilkan modal yang menyebut **"Suspend akun dan cabut Premium"**, dampak pada sisa masa berbayar, dan minta alasan wajib. Jangan memakai tombol yang menyembunyikan konsekuensi tersebut.
2. Dalam **satu transaksi database**: kunci dan periksa ulang pelaku/target, ubah status menjadi `suspended`, **revoke semua grant Premium yang masih berlaku/terjadwal**, hitung akses efektif menjadi `Free`, putus seluruh sesi/token aktif, rotasi penanda keamanan, dan simpan audit lengkap (aktor, target, waktu, alasan, grant terdampak). Histori order, settlement, periode, dan keputusan tidak ditimpa atau dipalsukan.
3. Aksi berulang harus idempoten. Endpoint, unduhan/aset privat, sesi lama, dan cache yang dapat dikendalikan server tidak boleh memberi Premium setelah Suspend. Penolakan login tidak boleh hanya bergantung pada label UI.
4. **Unsuspend** mengembalikan `account_status=active`, **tetapi akses tetap `Free`**; Premium lama **tidak aktif kembali otomatis**. Pemulihan hak berbayar, kompensasi masa tersisa, atau pengembalian dana harus melalui keputusan Owner yang eksplisit, tercatat, sesuai ketentuan layanan, dan **tidak membuat pembayaran fiktif**.
5. Kebijakan ini harus dinyatakan pada syarat layanan karena dapat menghentikan masa berbayar sebelum tanggal akhir. Notifikasi dan mekanisme banding/bantuan harus tersedia. Pembayaran pending tidak otomatis dianggap masuk atau disetujui ketika akun Suspended.

### 3.4. Kontrak Hard delete permanen

**Owner berhak melakukan Hard delete akun User maupun staf lain** sesuai batas peran di atas. Admin boleh Hard delete **akun User biasa saja**; tidak boleh menghapus Admin/Owner. Tidak seorang pun boleh menghapus dirinya sendiri melalui aksi staf; Owner aktif terakhir wajib dilindungi.

- **Sebelum penghapusan:** panel memperlihatkan identitas akun, role, status, akses Premium, sesi, order dan data yang terdampak. Wajib konfirmasi berlapis: ketik ulang **email akun target**, isi **alasan**, dan reautentikasi/MFA untuk tindakan sensitif sesuai kebijakan. Tampilkan peringatan **"Permanen—tidak dapat dibatalkan"**.
- **Saat penghapusan:** server memeriksa ulang izin, mengunci target, mencabut sesi, lalu menghapus akun dan data terkait yang boleh dihapus secara atomik/terkendali. Hindari akun atau akses yatim. Jangan menghapus order, bukti keuangan, atau audit yang wajib dipertahankan menurut kewajiban retensi; simpan hanya jejak minimum yang dibutuhkan, dengan identitas dihapus/dipseudonimkan sesuai kebijakan.
- **Sesudah penghapusan:** akun tidak dapat login atau mendapatkan Premium; email boleh dipakai kembali hanya sesuai kebijakan identitas/retensi. Audit mencatat pelaku, alasan, waktu, dan identitas referensi minimum tanpa membocorkan kata sandi atau token. Berkas hasil ekspor dan data lokal pada perangkat pengguna **tidak otomatis terhapus** oleh perintah server; jelaskan batas ini dengan jujur.
- **Pemulihan:** Hard delete bukan Suspend. Pengembalian membutuhkan pemulihan cadangan yang sah atau pendaftaran baru sesuai kebijakan, bukan tombol Undo palsu. Uji penolakan operasi pada Owner terakhir, diri sendiri, dan target yang tidak berwenang.

## 4. Pembayaran Premium paling sederhana

**Default:** satu paket per website, **transfer bank manual**, prabayar, perpanjangan manual, **tanpa auto-debit**. Nama paket, harga, durasi, fitur, mata uang, rekening, kontak, dan ketentuan **ditentukan per website**, bukan disalin otomatis dari website lain. Pembayaran nyata **nonaktif** sampai data bisnis dan operasional disahkan.

1. Server membuat **order unik sebelum transfer** dan menyimpan snapshot paket, versi harga, durasi, nominal, mata uang, rekening/penerima, serta instruksi.
2. Pelanggan mentransfer dan menekan **Saya sudah bayar**; status tetap **menunggu verifikasi**.
3. Admin mencocokkan **dana yang benar-benar diterima** dengan mutasi bank, rekening, nominal, mata uang, dan identitas transaksi. Screenshot atau WhatsApp saja **tidak mengaktifkan Premium**.
4. Persetujuan yang sah mencatat settlement, grant/masa akses, dan audit dalam transaksi yang aman. Satu pembayaran tidak boleh dipakai untuk dua aktivasi; permintaan ulang tidak menggandakan hak.
5. Aktivasi dimulai dari persetujuan dana. Perpanjangan dihitung dari `max(waktu_persetujuan, akhir_akses_aktif) + durasi_paket` supaya sisa masa akses tidak hilang.
6. Ketika Premium habis, akses fitur berbayar berhenti; akun, riwayat pembayaran, bantuan, dan berkas yang sudah diekspor tetap dapat diakses sesuai kebijakan penyimpanan.
7. **Suspend menurunkan hak Premium menjadi Free dan mencabut grant aktif**, sesuai §3.3. Keputusan tersebut tidak menghapus settlement atau me-reset transaksi; pemulihan Premium perlu persetujuan Owner baru yang tercatat.


### 4.1. Data CANON pembayaran DYNANCA

Data berikut merupakan **profil pembayaran dan kontak kanonis DYNANCA** yang dapat dipilih untuk website berbayar. **Pelanggan memilih satu metode untuk satu order**, bukan membayar semua rekening. Nominal **Rp200.000 (IDR)** dan **NZD 20 (NZD)** adalah harga tetap berdasarkan metode, **bukan konversi kurs otomatis**.

| Metode | Bank | Nomor rekening | Nama penerima | Nominal | Mata uang |
|---|---|---|---|---|---:|---|
| BCA — Malvin Gandi | BCA | `8705485387` | Malvin Gandi | Rp200.000 | IDR |
| ANZ Bank — Malvin Gandi | ANZ Bank | `06-0323-0820265-00` | Malvin Gandi | NZD 20 | NZD |
| BCA — Mursofi | BCA | `553-088-7962` | Mursofi | Rp200.000 | IDR |

**Kontak bantuan dan konfirmasi pembayaran:**

| Kontak | WhatsApp | Tautan langsung |
|---|---|---|
| MURSOFI | +62 897-8197-222 | https://wa.me/628978197222 |
| MALVIN | +64 22 307 9076 | https://wa.me/64223079076 |

Aturan penggunaan data ini:

- Di **checkout**, tampilkan nama bank, **nomor rekening**, **nama penerima**, **nominal**, **mata uang**, dan **ID order**, serta tombol **Salin nomor rekening**. Bedakan dua pilihan BCA berdasarkan penerimanya.
- Simpan nomor rekening sebagai **string**, bukan angka, agar awalan `06` dan tanda hubung pada rekening ANZ tidak berubah. Snapshot order menyimpan metode, rekening tujuan, penerima, nominal, mata uang, dan versi kebijakan pada saat order dibuat.
- Tampilkan kedua kontak WhatsApp pada **`/support`**, checkout, dan halaman status pembayaran. Pesan bantuan boleh memuat **ID order**, tetapi tidak boleh otomatis berisi kata sandi, token, atau data pribadi sensitif.
- Klik **Saya sudah bayar**, mengirim WhatsApp, atau mengunggah bukti transfer **tidak mengaktifkan Premium**. Aktivasi hanya setelah Admin memeriksa dana masuk dan mencatat settlement sah.
- **Durasi langganan, fitur, pajak, biaya transfer, refund, identitas usaha, dan waktu verifikasi pembayaran tetap ditetapkan untuk produk yang bersangkutan**. Data rekening di atas **tidak otomatis menentukan durasi 370 hari atau paket tahunan**.
- Nomor rekening dan kontak di atas adalah data yang diberikan dalam canon, **bukan bukti verifikasi rekening, layanan bank, atau nomor kontak secara langsung**. Owner wajib mengesahkan kesiapan penggunaannya sebelum pembayaran produksi diaktifkan.

**Data minimum:** `users` (role/status/security stamp), sesi/reset password, `orders`, `settlements`, `access_grants` atau `subscriptions` (termasuk status revoke), proyeksi `premium_access` bila diperlukan, dan `audit_logs` (aksi create/suspend/unsuspend/revoke/hard-delete). Paket boleh memakai konfigurasi berversi. Jangan membangun gateway, banyak paket, multi-tenant, ERP, atau penyimpanan cloud dokumen bila tidak diperlukan.

## 5. CONTRACT ANTI-INSPECT — wajib untuk setiap website baru

**Anti-inspect adalah lapisan pencegahan ringan, bukan DRM atau keamanan hak akses.** Semua website baru **wajib** memiliki tiga lapisan berikut:

1. **Perlindungan utama server:** rahasia, jawaban eksklusif, data pelanggan, API privat, dan aset Premium tidak dipublikasikan sebelum pemeriksaan hak akses. Respons privat tidak boleh bocor melalui repo, build, domain alternatif, CDN, atau cache.
2. **Hardening produksi:** minifikasi aset, larangan mempublikasikan source map/debug/secret yang tidak diperlukan, allowlist distribusi, HTTPS, header keamanan dan CSP yang sesuai, serta pemeriksaan dependensi.
3. **Guard anti-inspect frontend ringan:** pasang **satu modul** yang diaktifkan pada halaman konten/latihan sesuai karakter produk untuk menghambat sebagian shortcut inspeksi umum bila aman. Implementasi harus **fail-open** (bila guard gagal, aplikasi tetap dapat digunakan), tidak menghapus data, tidak membekukan halaman, dan tidak diperlakukan sebagai bukti pencegahan salin yang mutlak.

**Pengecualian wajib agar SaaS tetap berfungsi:** guard shortcut **tidak boleh mengganggu** login, daftar, reset password, dashboard/akun, pembayaran, panel admin, password manager, autofill, clipboard rekening, keyboard, pembaca layar, dan navigasi. Pada editor, alat tulis, atau aplikasi produktivitas, **copy/paste, seleksi, undo/redo, pencarian, ekspor, cetak, fokus, dan input IME harus tetap bekerja**; nonaktifkan intersepsi shortcut yang bentrok pada area tersebut. Situsnya tetap memakai lapisan keamanan server dan hardening produksi.

**Batas teknis:** pengguna dapat memeriksa HTML/JS dan byte yang telah diterima browser. Memblokir F12/klik kanan **tidak mengunci konten Premium**. Jika konten benar-benar eksklusif, **jangan kirim byte konten itu kepada pengguna tanpa hak**; pemeriksaan dilakukan di server sebelum data/aset diberikan.

## 6. Mesin produk, data dan akses offline

- **Mesin produk tetap terpisah** dari mesin SaaS: Laravel mengelola akun, pembayaran, dan izin; aplikasi mengelola latihan, editor, dokumen, atau fungsi produknya.
- Jangan mengirim dokumen pribadi atau hasil kerja lokal ke server hanya untuk menjalankan pembayaran/login. Bila penyimpanan lokal digunakan, jelaskan bahwa data tidak otomatis tersinkron antarakun/perangkat.
- Jangan menghapus dokumen lokal saat logout atau masa Premium habis. Sediakan ekspor/impor jika produknya memerlukan pemindahan proyek.
- Jika aplikasi memakai Service Worker/offline, **periksa cache, instalasi, pembaruan, dan URL aset langsung**. Server bisa menolak unduhan baru setelah Premium berakhir, tetapi **tidak bisa menjamin penarikan kembali salinan yang sudah tersimpan offline**. Jangan menjanjikan revokasi offline sempurna atau menutupi konflik tersebut dengan anti-inspect.

## 7. Laravel Cloud dan penerimaan rilis

**Standar:** satu repository produk → satu aplikasi Laravel Cloud → **staging terpisah** → pengujian nyata → produksi setelah persetujuan. Gunakan **managed MySQL** dan sesi/cache database untuk kebutuhan awal; Blade dan autentikasi Laravel sudah cukup. Pertahankan framework/komponen yang memang telah dipakai jika kompatibel. Jangan menambah layanan hanya untuk memperumit autentikasi.

- Simpan `.env` dan secret **di environment**, bukan GitHub/ZIP. `APP_KEY` stabil per environment; HTTPS dan `APP_DEBUG=false` pada produksi.
- Build dari lockfile yang sesuai. Jalankan migrasi yang aman dan kompatibel; **jangan `migrate:fresh`, `db:wipe`, atau reset akun produksi**. Buat backup serta prosedur rollback sebelum deploy.
- Lindungi seluruh aset Premium, bukan hanya halaman depan atau tombol aplikasi. Uji **anonim, Free, pending, Premium aktif, kedaluwarsa, suspended, Admin/Owner**, URL langsung, dan akun lain.
- Uji perjalanan nyata sampai tuntas: **daftar → login → dashboard → bayar (simulasi aman) → approval → buka produk → logout → login ulang**. Uji penolakan pembayaran palsu, duplikasi transfer, perpanjangan, dan tanggal kedaluwarsa. **Uji juga Owner/Admin membuat User, batas mengelola staf, Suspend Premium→Free, Unsuspend tetap Free, pencabutan sesi, Hard delete terkonfirmasi, dan perlindungan Owner aktif terakhir.**
- Uji anti-inspect **pada semua website baru**, termasuk bahwa login, aksesibilitas, editor, ekspor, dan clipboard **tetap bekerja**. Periksa juga mobile, cache lama, serta Service Worker bila ada.
- Kaitkan bukti dengan **commit, build, migrasi, environment, domain, waktu, dan hasil aktual**. Status `PASS` hanya untuk pemeriksaan yang sungguh dijalankan; bedakan **siap build, siap deploy, staging teruji, produksi terverifikasi,** dan **siap menerima pembayaran nyata**.
- Jangan membuka pembayaran produksi sebelum rekening, harga, durasi, pajak/biaya, refund, privasi, dukungan, email/reset akun, serta prosedur verifikasi dana telah disahkan.

## 8. Data konfigurasi per website (wajib diisi, bukan fitur baru)

```yaml
product_name: "NAMA_WEBSITE"
repository: "OWNER/REPO"
hosting: "Laravel Cloud"
database: "Managed MySQL khusus website ini"
login: "email + password"
roles: [user, admin, owner]
admin_can_create_user: true
owner_can_create_user_admin_owner: true
admin_can_suspend_and_delete_regular_user: true
owner_can_manage_staff: true
suspend_policy: "suspended + revoke Premium + effective_tier Free"
unsuspend_policy: "active + remain Free; restore Premium only by explicit Owner grant"
hard_delete_policy: "typed email + reason + sensitive-action reauth + owner-last protection"
account_route: "/account"
admin_route: "/admin"
product_route: "/app"            # sesuaikan dengan produk
premium_required: true           # untuk fitur berbayar; Free tidak dapat menggunakannya
plan_name: "PAKET_PRODUK"
payment_profile: "DYNANCA_CANON | KHUSUS_WEBSITE | NONE"
price_and_currency: "Berdasarkan metode terpilih §4.1 jika DYNANCA_CANON; selain itu DISETUJUI_PEMILIK"
duration_days: "DISETUJUI_PEMILIK"
payment_methods: "Jika DYNANCA_CANON: 3 rekening pada §4.1; pelanggan pilih satu per order"
support_contacts: "Jika DYNANCA_CANON: 2 WhatsApp pada §4.1"
payment_activation: "setelah settlement disetujui Admin"
payments_enabled: false          # tetap nonaktif sampai seluruh syarat bisnis siap
anti_inspect: "WAJIB: server guard + build hardening + frontend guard aman"
staging: "ENVIRONMENT_STAGING"
production_release: "PERSETUJUAN_EKSPLISIT"
```

Nilai ini adalah **kontrak pengisian untuk tiap website**, bukan `.env` atau konfigurasi Laravel yang otomatis dikenali. Jika suatu website tidak berbayar, nyatakan `premium_required: false` dan hapus modul pembayaran yang tidak diperlukan. **Profil `DYNANCA_CANON` memakai data persis pada §4.1 hanya ketika dipilih dan diverifikasi Owner**; untuk profil khusus website, tetapkan data yang berbeda melalui konfigurasi sendiri. Jangan otomatis mengaktifkan pembayaran, menyalin data lintas produk, atau mengubah order lama.

---

**Definisi selesai:** pengguna dapat mendaftar dan login tanpa kerumitan, menggunakan fitur **sesuai hak**, dan logout/login ulang; **Owner dapat membuat akun User, menangguhkan akun sehingga Premium benar-benar berubah menjadi Free, mengaktifkan kembali tanpa memulihkan Premium otomatis, dan melakukan Hard delete dengan konfirmasi**, serta Admin menjalankan hanya kewenangan yang diizinkan; Premium tidak dapat dilewati melalui URL atau aset; Owner aktif terakhir terlindungi; verifikasi pembayaran tidak dapat dipalsukan; anti-inspect terpasang tanpa merusak pengalaman; serta deployment Laravel Cloud terbukti pada versi dan URL yang sama.
