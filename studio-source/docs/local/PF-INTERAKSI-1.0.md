# Kontrak interaksi PaperForma 1.0

Cakupan IG adalah Studio beserta pratinjau dokumen aktifnya. Beranda, contoh beranda, dan panduan mendukung seleksi, salin, menu konteks, dan cetak bawaan browser.

IG-01 — F12
Intersep pada konteks halaman yang dapat dikendalikan bila event diterima dan cancelable. Uji saat fokus di shell, editor dan preview/frame yang bisa dijangkau. Catat shortcut yang ditangani browser/OS sebelum halaman sebagai batas platform, bukan PASS palsu.

IG-02 — Ctrl+Shift+I
Intersep permintaan shortcut inspector pada konteks halaman yang dapat dikendalikan. Jangan memblokir seluruh tombol Ctrl/Shift atau input biasa.

IG-03 — Ctrl+Shift+J
Intersep shortcut console pada konteks yang sama, tanpa polling atau loop yang menghabiskan CPU.

IG-04 — Ctrl+Shift+C
Intersep shortcut inspector. Ctrl+C biasa untuk isi editor pengguna dan tombol salin resmi harus tetap bekerja.

IG-05 — Ctrl+U
Intersep shortcut View Source yang diterima halaman. Jangan mengklaim ini melarang akses langsung terhadap berkas statis yang telah dikirim ke browser. Jika chord bertabrakan dengan fungsi editor pada platform tertentu, dokumentasikan pemetaan dan sediakan kontrol editor yang berfungsi.

IG-06 — Ctrl+S
Cegah browser Save Page pada halaman aplikasi. Jika shortcut simpan proyek memang tersedia/diimplementasikan, boleh arahkan ke simpan proyek lokal dengan status commit yang jujur; jika tidak, tampilkan petunjuk singkat ke tombol Simpan proyek. Tombol simpan, cadangan dan unduh resmi tetap aktif. Jangan menutup dialog file picker atau menghapus hasil unduhan pengguna.

IG-07 — Right click
Cegah contextmenu pada area terlindungi jika event dapat dibatalkan. Di editor/form, pertahankan menu penyuntingan atau sediakan menu lokal setara yang benar-benar mendukung cut/copy/paste yang tersedia. Jangan merusak paste, pemeriksaan ejaan atau akses keyboard. Catat jalur browser yang memang tidak mengirim event; jangan menganggapnya dapat dipaksa tertutup.

IG-08 — Drag
Cegah drag native teks/gambar dari permukaan terlindungi. Pertahankan dropzone impor resmi, drag berkas dari perangkat, pemilihan teks editor, scrollbar, resize panel, slider, dan pengurutan internal bila ada. Uji pembatalan drag serta cegah drop di luar dropzone menavigasikan halaman dan menghilangkan pekerjaan.

IG-09 — Text selection
Batasi seleksi pada shell/preview terlindungi dengan CSS/event yang sesuai. Pulihkan seleksi di editor, input/textarea/contenteditable, pencarian, pesan pemulihan dan nilai yang ditandai boleh disalin. Jangan memasang user-select:none secara global tanpa pengecualian, jangan memakai overlay yang memblokir tautan/scroll/fokus, dan jangan mengubah isi sumber. Preview RC13 sebelumnya mempertahankan seleksi; catat perubahan kebijakan ini secara berversi dan sediakan akses isi melalui editor/aksi salin resmi.

IG-10 — Print
Intersep Ctrl+P dan padanan Cmd+P yang diterima halaman pada shell/preview, agar pengguna diarahkan ke tombol cetak/ekspor resmi. Untuk pencetakan shell melalui menu browser, gunakan aturan media print yang menampilkan petunjuk singkat menggunakan tombol resmi; jangan mengklaim halaman dapat membatalkan seluruh dialog cetak OS.
Jalur resmi Siapkan Cetak / Cetak / Ekspor PDF HARUS tetap menghasilkan dokumen. Gunakan konteks cetak aplikasi yang memang disiapkan dan tervalidasi. Jangan mengosongkan window.print global, jangan menyembunyikan seluruh body untuk semua konteks, dan jangan membiarkan print CSS shell bocor ke output PDF. Persiapan ini adalah kontrol alur lokal, bukan otorisasi kriptografis.
Jaga lifecycle frame: cancel, retry, afterprint, unknown, dispose dan pelepasan Blob. Jangan menganggap afterprint berarti tersimpan. Jangan mengubah DOM/CSS hasil pagination setelah hash/integritas dihitung; bila ada perubahan pada input layout, ulangi pipeline dan pemeriksaannya.

IG-11 — Ctrl+A
Cegah Select All pada shell/preview terlindungi. Di editor, input, textarea, pencarian dan contenteditable, Ctrl+A harus tetap memilih isi bidang aktif, sehingga pengguna dapat mengganti/menyalin naskahnya. Jangan mengalihkannya ke seluruh halaman atau menghapus isi.

Padanan platform:
Tambahkan kombinasi yang relevan pada platform yang memang didukung, termasuk Cmd+S/A/P/U dan Cmd+Option+I/J/C pada macOS. Jangan mengganti semua Ctrl menjadi Cmd secara membabi buta; uji kombinasi nyata, fokus, layout keyboard, AltGraph, key repeat, IME/composition dan modifier. Hindari API keyCode yang deprecated bila API modern cukup. Jangan menangkap penekanan tombol dari browser chrome atau sistem operasi yang tidak diberikan kepada halaman.

Implementasi dan integrasi:
- Pusatkan kebijakan dalam modul kecil yang dapat diuji, terpasang pada build produksi dan memiliki lifecycle attach/detach yang jelas.
- Gunakan target/composedPath dan konteks fokus yang benar untuk pengecualian. Jangan hanya memeriksa satu tag lalu merusak editor bersarang.
- Event dari iframe tidak otomatis bubble ke induk. Pasang listener dari host pada dokumen/frame same-origin yang memang dapat diakses setelah load, dan bersihkan saat srcdoc/frame diganti. Catat batas konteks yang tidak dapat diakses.
- Jangan menambah allow-scripts pada preview yang sengaja tanpa skrip; jangan mengendurkan CSP/sandbox atau memasukkan skrip dari dokumen pengguna agar guard dapat berjalan.
- Proteksi layar tidak boleh masuk ke artefak HTML/PDF/ZIP pengguna sebagai skrip anti-debug, watermark, atau CSS yang merusak cetak/seleksi, kecuali ada permintaan terpisah. Keluaran dokumen tetap mempertahankan kontrak ekspor.
- Notifikasi blokir harus singkat, tidak modal berulang, dan tidak membanjiri pembaca layar. Fungsi utama tetap dapat diakses dengan keyboard.
- Tidak ada debugger loop, interval console.clear agresif, pemaksaan tutup tab, deteksi DevTools lewat ukuran jendela yang membuat halaman kosong, crash/hang browser, pemblokiran zoom, atau penghapusan source/proyek sebagai reaksi inspect.
- Tidak ada rahasia/private key yang ditanam di frontend. Minifikasi dan tidak menerbitkan source map boleh menjadi kebersihan rilis, tetapi jangan disebut sebagai jaminan kerahasiaan kode.
- Batas browser tidak boleh dijadikan alasan untuk tidak mengimplementasikan penangkapan event yang memang bisa dilakukan. Implementasikan, ukur cakupannya dan laporkan batasnya dengan jujur.

Uji IG wajib:
Uji semua IG-01–IG-11 pada dist produksi dengan guard aktif: shell, editor, form, preview, iframe cetak, popup/modal, focus transition dan rebuild preview. Gunakan uji unit untuk klasifikasi event serta uji browser nyata untuk perilaku pengguna. Dispatch event sintetis yang dicegah saja tidak membuktikan shortcut native browser telah terblokir.
Uji positif bahwa mengetik, memilih/copy/paste, Ctrl+A editor, undo/redo, pencarian, IME, import file/dropzone, tombol simpan, unduh dan print resmi tetap bekerja. Amati berkas PDF yang benar-benar dihasilkan dan integritasnya. Ukur tidak ada handler ganda, kebocoran listener atau regresi G09 akibat guard.
Pisahkan status IMPLEMENTED_AND_VERIFIED, FAILED, NOT_RUN dan BROWSER_RESERVED_OR_NOT_CANCELABLE dengan penjelasan. Semua bagian yang controllable harus lulus. Batas platform yang terverifikasi bukan klaim anti-inspect absolut dan bukan alasan untuk menyamarkan kegagalan implementasi.

Pada matriks rilis, PASS untuk gerbang IG berarti seluruh perilaku yang dapat dikendalikan halaman dan seluruh pengecualian editor/ekspor telah lulus. Status BROWSER_RESERVED_OR_NOT_CANCELABLE ditempatkan pada subkasus yang batas platformnya telah diperiksa dan dilaporkan; status itu tidak berarti shortcut browser berhasil diblokir. Batas yang baru diduga tetap NOT_VERIFIED/NOT_RUN dan tidak boleh dijadikan pengecualian terverifikasi. Definisi cakupan ini harus tercatat sebelum keputusan GO, tanpa menyamarkan kegagalan implementasi yang sebenarnya dapat diperbaiki.
