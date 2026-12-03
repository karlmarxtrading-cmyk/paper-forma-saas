# Pengukuran performa RC17 DYNANCA

Keputusan G09 **PASS** pada core `39e87c2248ee283095fc8db419ee49ff18cad77fe6d5ec4c01e5f3175ab9fdb5`, run `40cf38da-d085-4df6-adde-f74b7e401906`. Kontrol RC6 dipatok oleh `studio-source/tests/bench/performance-protocol.json`. Perbandingan berpasangan memakai Node v24.22.3, Chromium Linux, konfigurasi, fixture dan urutan warmup/AB pada tiap cohort. Batas asli p50 ≤1,05×, p95 ≤1,10×. Semua observasi, termasuk warmup, disertakan. Jumlah baris mentah 1.256.

| Cohort | Baris | Baris gagal | Rasio median terburuk | Rasio p95 terburuk | Kriteria |
|---|---:|---:|---:|---:|---|
| node-1.json | 328 | 0 | 0.8584 | 0.9456 | PASS |
| node-2.json | 328 | 0 | 0.8819 | 0.9805 | PASS |
| recovery-cohort-1.json | 300 | 0 | 0.8449 | 0.8903 | PASS |
| recovery-cohort-2.json | 300 | 0 | 0.7953 | 0.8522 | PASS |

Putaran sebelum optimasi berstatus FAIL. Preview kecil pada cohort browser kedua melampaui batas p95. Debounce pratinjau untuk input sampai 4.096 karakter berubah dari 120 ms ke 48 ms. Dokumen lebih panjang memakai jeda semula. Hash dan seluruh raw data kedua putaran tersedia di `evidence/performance/first/` dan `evidence/performance/final/`. Gunakan `studio-source/evidence/rc15/performance/recount.mjs` dengan kontrol RC6 beridentitas protokol untuk memeriksa ulang perhitungan. Uji distribusi lengkap per metrik di `cohort-recount.json` mencakup min, median, p95, maksimum, dan jumlah sampel. Tidak ada pemangkasan outlier.

## Portal dan asset privat

Waktu head respons Chromium untuk satu perjalanan HTTPS loopback, dalam ms. Untuk sampel tunggal, kedua persentil menunjuk observasi yang sama. Jalur kantor bank dan domain Cloud belum diukur.

| Permintaan | n | p50 | p95 |
|---|---:|---:|---:|
| GET / | 5 | 122.6 | 136.3 |
| GET /account | 9 | 143.0 | 576.1 |
| GET /admin | 1 | 176.3 | 176.3 |
| GET /dashboard | 4 | 134.5 | 199.0 |
| GET /en | 2 | 132.7 | 430.4 |
| GET /login | 11 | 176.5 | 596.7 |
| GET /register | 1 | 173.5 | 173.5 |
| GET /studio/ | 3 | 165.3 | 232.2 |
| GET /workspace/access | 4 | 243.5 | 348.0 |
| GET /workspace/premium | 5 | 136.1 | 159.5 |
| POST /launch | 3 | 165.9 | 196.5 |
| POST /login | 8 | 586.6 | 771.2 |
| POST /logout | 2 | 127.8 | 141.4 |
| POST /register | 1 | 453.0 | 453.0 |
| POST /workspace/enter | 3 | 152.3 | 202.6 |

Aset `/studio/assets/main-C79CjYof.js` dikirim sebanyak 1,097,831 byte setiap kali. TTFB setelah cache dikosongkan 231.4 ms, permintaan ulang 308.6 ms. Tiga batch masing-masing empat permintaan serentak memberi p50 446.1 ms dan p95 1766.8 ms. Semua HTTP 200 dengan private/no-store. Sampel heap sebelum/sesudah 19,300,000/19,300,000 byte. Latensi ini memakai akun sintetis dan server PHP loopback. Sampel heap antartitik bukan peak RSS proses atau pengukuran kapasitas server Cloud. Berkas `evidence/browser/chrome/journey.json` memuat timing navigasi, resource, payload serta log selama penulisan. Profil memori setelah beberapa siklus print ada di `evidence/pdf/readback.json`.

## Fallback dan pembatalan

| Halaman PDF fisik | Bagian fixture | Jeda preview maksimum (ms) | Pembatalan (ms) | Hasil |
|---:|---:|---:|---:|---|
| 12 | 6 | 102.7 | 40.2 | PASS |
| 48 | 28 | 103.9 | 38.4 | PASS |
| 52 | 30 | 50.2 | 13.3 | PASS |
| 101 | 59 | 139.3 | 10.4 | PASS |
| 201 | 118 | 276.6 | 13.3 | PASS |
| 501 | 295 | 230.4 | 30.3 | PASS |
| 1000 | 590 | 390.0 | 28.4 | PASS |

Lihat `evidence/fallback/recount.json`, catatan 22 fase dan sampel ekspor. Jeda terlama pada satu percobaan tidak diperlakukan sebagai batas terburuk universal. Rangkaian fallback ini terpisah dari protokol kapasitas historis 15+30 repetisi, yang tidak disertifikasi ulang oleh receipt fallback.

## Mengulang protokol fallback

Mulai dari checkout bersih dengan kedua lockfile Node terpasang, build Studio produksi dan QA, kedua browser, Poppler dan dependensi Python penguji siap. Gunakan direktori output yang belum ada. Protokol mewajibkan identitas run acceptance aktif.

```sh
export PF_STUDIO_SOURCE="$PWD/studio-source"
export PF_REPLAY_SCRIPTS="$PWD/release/evidence/protocols"
export PF_CAPACITY_OUT="$(mktemp -d)"
(cd studio-source && node scripts/acceptance.mjs start)
python release/evidence/protocols/final-g5.py cancel 6 28 30 59 118 295 590
python release/evidence/protocols/recount.py
```

Untuk pengukuran G09 gunakan prosedur `studio-source/docs/verification-tools/qualify-g09.py` dan input RC6 sesuai fingerprint protokol. Spesifikasi tiap cohort, warmup, affinity CPU dan waktu disertakan bersama raw data. Snapshot alokasi heap browser dan waktu preview berbeda dari pengukuran perangkat fisik atau peak memory host.

## Waktu transaksi sintetis

Permintaan POST dari browser pada HTTPS loopback. Satu observasi per tindakan, beserta waktu tunggu hingga header respons dalam milidetik.

| Permintaan | HTTP | TTFB (ms) |
|---|---:|---:|
| /orders | 302 | 140.7 |
| /orders/{order}/claim | 302 | 169.4 |
| /admin/payments/{order} | 302 | 146.4 |

Data navigasi lengkap ada di `evidence/performance/transaction-ttfb.json`.
