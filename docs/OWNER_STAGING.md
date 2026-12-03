# Owner PaperForma di staging

Buka environment staging Laravel Cloud yang terhubung ke repository kandidat yang telah disetujui, lalu **Commands → Open console**. Jalankan perintah berikut di terminal interaktif. Ganti alamat email dengan alamat yang dapat Anda verifikasi.

```sh
php artisan env
php artisan help paperforma:owner
php artisan paperforma:owner --email="EMAIL_ANDA" --name="Owner PaperForma" --expected-environment=staging
```

Periksa environment, database dan identitas target. Jawab prompt konfirmasi lalu masukkan password baru dua kali. Masukan password tersembunyi. Gunakan sekurang-kurangnya 12 karakter, huruf besar dan kecil, angka dan simbol, dengan panjang paling banyak 72 byte. Simpan password di pengelola kata sandi. Console memerlukan TTY yang mendukung input tersembunyi.

Untuk mempromosikan akun yang memang sudah ada, cocokkan ID dan email dahulu. Jalankan perintah yang sama dengan opsi tambahan `--promote-existing`. Kredensial, faktor, nama, riwayat dan masa Premium akun tersebut dipertahankan. Promosi memutar security stamp sehingga sesi lama kehilangan otorisasi. Eksekusi ulang pada owner aktif mencatat hasil noop. Akun yang ditangguhkan harus ditangani melalui proses terpisah.

Masuk ke portal, tuntaskan verifikasi email, lalu aktifkan dan konfirmasi autentikator melalui pengaturan keamanan. Buka `/admin`, konfirmasikan password dan kode autentikator. Sebelum mengubah email, mencabut faktor atau menghapus owner aktif terakhir, siapkan owner kedua yang sudah terverifikasi dan memiliki MFA. Kewenangan owner mencakup pemeriksaan pembayaran dan pengelolaan izin pemeriksa. Pemilik pesanan dilarang menyetujui pesanannya sendiri. Hak Premium hanya berasal dari ledger yang sah.

Command membuat akun dengan email belum terverifikasi. Masuk dengan kata sandi yang baru dibuat, lalu gunakan tombol kirim tautan pada halaman verifikasi. Status penerimaan email perlu diperiksa pada kotak surat yang benar. Akses panel memerlukan verifikasi dan faktor admin terbaru. Studio hanya dapat dibuka pada origin portal oleh akun dengan Premium aktif.

## Bagian panel

| Referensi | PaperForma |
| --- | --- |
| Dashboard | Jumlah akun, Premium aktif dan pesanan yang menunggu pemeriksaan dari basis data |
| Users | ID pengguna, pencarian email, pembatasan dan akhir masa Premium |
| Admin audit | Transisi status pembayaran beserta identitas pelaku |
| Owner decisions | Pemberian atau pencabutan izin pemeriksa dan jejak audit owner |
| Premium requests | Antrean pembayaran manual dan konfirmasi mutasi |
| Entitlement history | Periode akses dari pemberian hak yang tercatat |
| Back to site | Beranda portal |
| Content | Alat dokumen dan tautan contoh pada dasbor |
| Import from ZIP | Impor cadangan .pfproj melalui Studio Premium |
| Question banks | Padanan produk berupa templat dokumen dan contoh keluaran |
| Questions | Padanan produk berupa isi dan blok dokumen di perangkat pengguna |

Audit mencatat ID target, perubahan hak, waktu, jenis operasi serta ID korelasi. Atribusi operator console terbatas pada log akses penyedia. Catat ID korelasi untuk mencocokkannya dengan akses console. Berkas proyek dan isi naskah berada di perangkat pengguna. Guard browser membatasi beberapa pintasan pada antarmuka. Otorisasi, pemeriksaan sesi, dan akses aset dilakukan di server.
