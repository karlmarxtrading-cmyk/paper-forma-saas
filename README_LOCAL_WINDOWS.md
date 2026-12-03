# Menjalankan PaperForma di Windows

Gunakan proyek Laravel dari [README](README.md) dan PHP 8.4 dengan ekstensi SQLite atau MySQL. Di PowerShell salin template dengan `Copy-Item .env.example .env` dan buat berkas SQLite dengan `New-Item database/database.sqlite -ItemType File` untuk instalasi pengembangan yang baru. Jalankan perintah Composer, npm, Artisan dan katalog dari root proyek. Untuk build Studio gunakan `Push-Location studio-source`, jalankan `npm ci` dan `npm run build`, lalu `Pop-Location`.

Gunakan akun Premium sintetis di lingkungan uji. Pada RC17, dua PDF yang dihasilkan driver Microsoft Print to PDF kehilangan lapisan teks. Lihat [hasil kualifikasi](release/TEST_RESULTS.md) sebelum menggunakan hasil cetak untuk pencarian atau seleksi teks.
