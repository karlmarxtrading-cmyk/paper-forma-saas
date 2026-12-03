> **Arsip RC15.** Untuk kandidat SaaS RC17 dengan Studio Premium gunakan [panduan Laravel Cloud](../deploy/LARAVEL_CLOUD.md).

# Operasi, insiden dan pemulihan

## Alat yang tersedia

| Perintah | Fungsi dan batas |
|---|---|
| `php artisan paperforma:preflight --json` | Memeriksa konfigurasi deployment tanpa menghubungi DB atau SMTP; tidak memberikan predikat production ready. |
| `php artisan paperforma:health --json` | Membaca koneksi DB, jumlah pekerjaan antrean siap, usia tertua dan jumlah failed jobs; tidak mengirim email atau mengubah data. |
| `php artisan paperforma:reconcile --json` | Membandingkan ledger internal, periode Premium dan total per tanggal UTC/rekening/mata uang; tidak menggantikan mutasi bank asli. |
| `php artisan studio:prune-credentials --json` | Menghapus kredensial studio yang sudah kedaluwarsa dalam batch dan batas waktu; tidak menyentuh proyek browser. |
| `php tools/verify_core.php` | Memeriksa seluruh 186 file distribusi terhadap manifest staging tanpa mengubah file. |

## Memantau layanan

Gunakan pemantauan di sisi server/penyedia. Studio tidak memiliki heartbeat, analytics, pengawas DOM atau request Premium per ketikan. Pantau HTTP 5xx/latensi portal, koneksi database, pekerjaan gagal, umur job, worker hidup, scheduler dan kapasitas disk/database. Ambang contoh health CLI adalah 300 detik untuk job siap; ambang ini bukan SLA yang telah disetujui pemilik. Pasang penerima alert yang nyata dan lakukan uji pengiriman setelah penerima serta layanan diotorisasi. Konfigurasi dan uji lokal tidak membuktikan alert operator Cloud sudah diterima.

Jangan masukkan body request, cookie, tiket, password, kode TOTP, tautan reset, secret database/SMTP atau naskah ke log. Untuk tiket gunakan hanya hitungan dan status, bukan token atau digest yang tidak diperlukan. Log akses ingress wajib menghindari body dan query URL pemulihan akun. Framework APP_DEBUG harus false. Proyek, gambar naskah, preview dan ekspor tidak disimpan oleh backend.

## Pembayaran dan penghentian sementara

`PAPERFORMA_CHECKOUT_ENABLED=false` menghentikan pembuatan order baru. `PAPERFORMA_REVIEW_ENABLED=false` menghentikan keputusan review baru. Riwayat dan pelaporan transfer yang telanjur dibayar tetap tersedia. Terapkan perubahan konfigurasi melalui deployment yang diketahui, kemudian uji POST langsung ditolak. Sakelar konfigurasi bukan pencabutan retroaktif transaksi yang sudah melewati titik penguncian dan berhasil commit.

Admin harus cocokkan bank, rekening penerima, mata uang, nominal, waktu dan referensi mutasi asli dengan snapshot order. Form sekarang meminta rekening yang benar-benar menerima uang dan alasan keputusan. Tombol pelanggan "Saya sudah bayar" hanya mengajukan pemeriksaan. Referensi dibatasi pada namespace rekening penerima; kode tidak mengarang aturan penyamaan huruf besar/kecil bank. Jangan melakukan approval ulang untuk mengirim ulang notifikasi.

`paperforma:reconcile` adalah pemeriksaan baca-saja: laporan mismatch harus diselidiki. Jangan memperbaiki ledger dengan menghapus order, grant atau audit. Koreksi/refund/retensi memerlukan kebijakan pemilik dan alur kompensasi yang disetujui. Belum ada izin untuk menetapkan kebijakan refund melalui dokumen ini.

## Gangguan SMTP atau worker

Timeout SMTP 15 detik, timeout job/worker 60 detik dan `retry_after` minimum 90 detik. Job akun/pembayaran memakai lima percobaan dengan backoff 30/120/300/900 detik. Setelah SMTP pulih, periksa job gagal melalui akses operator privat; jalankan `php artisan queue:retry UUID` untuk UUID terkait. `queue:retry all` hanya setelah memastikan semua job layak dikirim ulang. Restart worker melalui supervisor platform, lalu periksa antrean menurun dan penerimaan sandbox. Simpan bukti tanpa isi pesan atau tautan rahasia.

Pengiriman SMTP bersifat **at-least-once**. Bila worker mati sesudah server menerima pesan tetapi sebelum job dihapus, penerima dapat memperoleh pesan yang sama lagi. Fixture notifikasi keamanan akun membuktikan Message-ID yang stabil dan data identitas yang tetap sama. Fixture pembayaran terpisah, `tools/test_payment_mail_worker.py`, membuktikan Message-ID yang stabil, pemulihan job gagal, serta ledger dan masa Premium yang tidak berubah akibat pengiriman ulang. ID tersebut menghubungkan intent dalam payload antrean dengan pesan SMTP; ID yang sama tidak menjamin penyedia email akan menghapus duplikat. Jangan menyebut pengiriman exactly-once.

## Backup dan restore

Aktifkan backup otomatis terenkripsi serta retensi/akses sesuai keputusan pemilik dan layanan yang tersedia. Ukur RPO/RTO sebenarnya; angka proposal dalam kontrak tidak dianggap terpenuhi hanya karena restore kecil berhasil.

Untuk drill, ambil backup konsisten MySQL menggunakan akun berwenang, tulis di lokasi privat dengan izin terbatas, dan restore ke **database baru**. Bandingkan schema semantik, jumlah/digest baris terurut, ledger dan total per mata uang/rekening. Pertahankan database sumber. Raw dump, cookie, token dan alamat email tidak termasuk paket bukti publik. Sesudah backup, transfer bank yang terjadi belakangan harus direkonsiliasi sebelum cutover. Pemulihan database tidak boleh memberi dua grant untuk satu transfer.

`tools/run_disposable_mysql.py` membuktikan proses terhadap fixture sintetis pada instance MySQL milik pengujian yang baru. Tool menolak konfigurasi tercache, membatasi loopback, membuat akun schema khusus, menghapus data runtime dan credential sesudah selesai, serta menyimpan hash/count. Ini tidak membuktikan backup otomatis Cloud, enkripsi penyimpanan Cloud atau target RPO/RTO produksi.

## Rollback

Hentikan penjualan/review, catat commit dan identitas image aktif, ambil backup, lalu pilih artefak sebelumnya yang **kompatibel dengan schema dan penjagaan settlement baru**. Jangan menjalankan `migrate:rollback`, `migrate:fresh`, `db:wipe`, merotasi `APP_KEY`, atau menghapus cache/IndexedDB browser pelanggan.

Kode induk yang diunggah belum mempunyai sakelar review dan penegakan identitas settlement baru. Karena itu rollback penuh dengan mutasi pembayaran aktif ke kode tersebut belum aman. Drill membuktikan kode induk masih dapat membaca account/order pada schema hasil restore menggunakan akun SELECT-only; bukti ini tidak diberi label rollback produksi penuh. Untuk rollback writable, gunakan artefak revisi yang kompatibel dan telah diuji atau backport penjagaan ledger terlebih dahulu.

Setelah cutover, lakukan `paperforma:health`, rekonsiliasi, login, satu transaksi sintetis yang diotorisasi, studio dan ekspor. Untuk insiden privasi/akses, cabut kredensial jaringan yang terkena dan putar secret terkait melalui prosedur pemilik, sambil mempertahankan bukti serta proyek lokal. Mematikan akses server tidak menghapus salinan offline yang telah diinstal.

## Proyek pelanggan

IndexedDB dan cache terikat origin/profil browser. Login akun berbeda pada profil yang sama tidak otomatis menjadi pemisahan penyimpanan dokumen. Gunakan profil browser terpisah pada perangkat bersama dan simpan `.pfproj` sebelum berpindah origin/perangkat. Jangan menghapus penyimpanan browser sebagai perbaikan login. Jika sesi habis, buka portal dan masuk kembali di tab lain, buka studio, lalu kembali ke tab dokumen yang lama.
