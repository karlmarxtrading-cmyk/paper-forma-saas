# Verifikasi kapasitas dan cetak lokal

Gunakan kandidat yang dibangun dari lockfile, manifest produksi dan QA, Python terkualifikasi, Pandoc, PyMuPDF serta Chromium lokal. Jalankan dari root aplikasi setelah membuka satu run dengan `node scripts/acceptance.mjs start`. Variabel `PF_CHROME` dan `PF_PYTHON` menunjuk ke executable yang digunakan. Pisahkan G09, G10, matriks tambahan dan siklus pembatalan ke jendela pengukuran tersendiri. Catat lingkungan mesin dan pengulangan yang gagal.

## Kapasitas

G10 memakai 6, 30 dan 118 bagian, masing-masing lima pengulangan. Matriks tambahan memakai 6, 30, 59, 118, 295 dan 590 bagian, masing-masing lima pengulangan. Jumlah bagian adalah parameter sumber. Jumlah halaman berasal dari pembacaan ulang PDF fisik. Batas dari `tests/bench/performance-protocol.json` berlaku pada kedua pengukuran, termasuk pratinjau 10 detik, siap cetak 60 detik, progres pertama 2 detik, jarak progres 5 detik, jeda antarmuka 1 detik, pembatalan 2 detik dan kenaikan heap setelah proyek ditutup maksimum 8 MiB. Data mentah memuat waktu per tahap, progres yang tampak di UI, heap target CDP dan pemeriksaan sumber yang tersisa setelah pembatalan.

```bash
"$PF_PYTHON" docs/verification-tools/measure-local-gates.py capacity
"$PF_PYTHON" docs/verification-tools/measure-local-gates.py capacity-extended
"$PF_PYTHON" docs/verification-tools/measure-local-gates.py lifecycle
```

Setelah seluruh pengukuran waktu, PyMuPDF membuka ulang setiap berkas PDF yang benar-benar terbentuk. Oracle memeriksa jumlah halaman, byte dan SHA-256, font tertanam, urutan bagian, setiap paragraf, nilai tabel bertanda serta teks internal. Kontrol negatif mengubah isi yang diharapkan lalu menghitung ulang hash sumber. Pemeriksaan lain memberi jumlah halaman yang keliru. Laporan menyimpan semua hasil, termasuk pengulangan yang tidak menghasilkan berkas. Dua PDF contoh dari pengulangan pertama pada 295 dan 590 bagian tersedia jika ekspornya berhasil. Pengulangan berikutnya setelah galat memakai konteks browser baru dan mencatat reset itu. Pengulangan gagal tetap berada dalam keputusan.

Laporan G10 berada di `evidence/rc15/performance/capacity.json`; matriks tambahan berada di `evidence/rc15/performance/capacity-extended.json`. Dalam pengukuran QA, distribusi produksi dan distribusi QA masing-masing memiliki sidik jari. Enam pengukuran buku berikut memakai distribusi produksi.

## Buku, pembatalan dan dialog cetak

Tetapkan `PF_PRIVATE_SOURCE` ke naskah asli dan `PF_PRIVATE_OUT` ke folder terbatas di luar pohon aplikasi. Chromium mengakses server uji lokal. Untuk naskah asli, lalu lintas HTTP(S) selain loopback diarahkan ke proksi lokal tertutup. Simpan naskah, PDF dan HTML privat di luar arsip. Lima fixture sintetis dan ekspornya dapat dibagikan.

```bash
"$PF_PYTHON" docs/verification-tools/measure-local-gates.py books
"$PF_PYTHON" docs/verification-tools/measure-local-gates.py u-controls
"$PF_PYTHON" docs/verification-tools/measure-local-gates.py print-lifecycle
"$PF_PYTHON" docs/verification-tools/measure-local-gates.py record-books
"$PF_PYTHON" docs/verification-tools/verify-capacity-and-print.py
```

U05 juga membaca unduhan trigonometri dari empat templat yang diuji di G03. Tiap kasus buku mencatat import, PDF yang disiapkan di UI, unduhan HTML, respons Blob yang dipakai Chromium, byte PDF yang tersimpan dan hasil pembacaan fisik independen. `local-print-lifecycle.mjs` mengamati panggilan cetak asli dan event browser. Ia juga memberi respons platform terkontrol untuk menguji status tidak diketahui, percobaan ulang, penutupan frame dan pelepasan Blob.

Aplikasi hanya dapat mencatat permintaan cetak serta penutupan dialog yang dilaporkan browser. SHA-256 HTML berlaku pada HTML. SHA-256 PDF dihitung dari berkas PDF yang dibuka kembali. Bukti dialog Save/Cancel pada Windows, clipboard provider asli serta teknologi bantu berada pada G12–G14. Hasil sumber, kelompok, halaman dan perangkat dapat ditelusuri di `evidence/rc15/local-print-capacity/LOC-07.json` dan `LOC-08.json`.
