# Bukti penerimaan RC15

Kontrak induk yang dipulihkan berada di `docs/acceptance/`. Gunakan 103 kasus C, 14 gerbang Q dan 30 temuan F, lalu baca hasil kandidat pada paket penyerahan pendamping. Matriks homepage HP-A01–HP-A15 terpisah. File CSV 24 SA dan register audit terdahulu di folder ini merupakan rekaman historis. Kedua lockfile tersedia dan staging portal telah beroperasi pada commit induk b042dd0.

# Lingkup bukti

Manifest `CORE_FROZEN_MANIFEST.json` adalah baseline9.020 berkas RC15 asli. `STAGING_DIST.json` adalah186 berkas distribusi yang diwarisi dari input dan dipertahankan pada revisi ini.

File lain yang diwarisi dari ZIP aplikasi adalah bukti HISTORIS; tanggal, runtime, jumlah tes, status dan gate di dalamnya bukan otomatis hasil revisi terbaru. Hasil eksekusi revisi disimpan pada `evidence/implementation/` saat pengembangan dan disertakan sebagai `BUKTI/` dalam bundel penyerahan. Status kandidat dan pemetaan kasus terbaru berada pada laporan pendamping.

Sourcegit memuat kode/lock/tes/manifest, sedangkan artefak mentah pengujian dibundel terpisah agar repository tidak dipenuhi PDF/screenshot dari pengulangan. Manifest penyerahan mengikat commit/source, build, ZIP aplikasi dan hash bukti. Tidak ada secret atau dump database pelanggan dalam paket.
