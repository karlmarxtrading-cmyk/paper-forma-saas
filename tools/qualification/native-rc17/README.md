# Pengujian browser dan perangkat pada artefak yang sama

Workflow `qualification-saas-rc17-native.yml` membangun Studio dari lockfile cabang kualifikasi. Setiap berkas yang dilayani harus cocok dengan katalog HTTP. Artefak `rc17-native-input` mencatat commit, hash source/dist dan HTML hasil persiapan cetak resmi. Pengujian berjalan pada penyimpanan dan origin lokal masing-masing runner.

| Keluaran | Batas dan cara membaca |
|---|---|
| `rc17-browser-pdf` | Tujuh fixture PDF dan pemeriksaan memori dijalankan di Linux dengan Chrome dan Firefox stabil. Baca status setiap mesin dan isi pemeriksaan pada JSON, serta PDF yang dihasilkan. |
| `rc17-windows-print` | Firefox dengan UI dan dialog sistem sebenarnya. Periksa Cancel, Save dan Retry secara terpisah pada Save to PDF dan Microsoft Print to PDF. Screenshot halaman menunjukkan tampilan. Ekstraksi teks, penanda, jumlah font dan gambar di PDF menunjukkan apakah isinya dapat dicari dan disalin. |
| `rc17-firefox-zoom` | Firefox membaca pembesaran dari browser dan mengukur ulang viewport. Pada 400% harus ada 320 CSS px, klik pada Sumber, fokus pada editor dan hasil pengetikan. |
| `rc17-mobile-chromium` | Chromium desktop dalam mode sentuh 390 × 844. Penguji menghentikan proses browser, membuka profil disk yang sama, lalu mengimpor berkas .pfproj yang benar-benar diunduh ke profil disk baru. |
| `rc17-ios-touch` | Safari di simulator Apple dikendalikan oleh input sistem. Dua hasil JUnit mencatat perjalanan ketik/pratinjau serta perjalanan simpan, hentikan Safari dan buka ulang. Screenshot kegagalan turut disimpan. |
| `rc17-ios-storage` | Safari di simulator Apple menjalankan kontrol aplikasi lewat WebDriver/DOM, IndexedDB dan pembacaan ulang ZIP hasil ekspor. Import mengisi file input aplikasi dengan byte berkas sintetis. Cakupan ini tidak mencakup dialog Files pada perangkat fisik. |

Untuk mengulang pembesaran pada ESR dari distribusi lokal, gunakan `PF_FIREFOX=/path/ke/firefox python tools/qualification/native-rc17/zoom-esr.py` dari root Laravel. Penguji membuat profil sementara, mengubah pembesaran halaman Firefox dan menjalankan klik serta pengetikan melalui WebDriver lokal. Simpan pengamatan awal dan pengulangan pada direktori terpisah melalui `PF_ZOOM_OUTPUT`.

Untuk mengulang alur seluler Chromium, gunakan Node sesuai lockfile, pasang dependensi Studio dan jalankan `PF_CHROME=/path/ke/chrome node tools/qualification/native-rc17/mobile-chromium.mjs` dari root Laravel. Direktori `PF_OBSERVED` dapat dipakai untuk menyimpan hasil terpisah setiap pengulangan. Seluruh dokumen pengujian dibuat khusus untuk pengujian ini.
