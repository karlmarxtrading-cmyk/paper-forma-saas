# Penerapan kontrak DYNANCA

Dokumen awal RC17 ada di `dynanca_saas.md`, SHA-256 `77377535fb41a47a1a4572b8b71b109f5422f186419939a241f8a03798805930`. Setiap baris penerimaan disalin beserta syarat asli ke `ACCEPTANCE.csv`; `FINDINGS.csv` memetakan 24 temuan ke implementasi dan tes. Semua status mengacu pada `SOURCE_PROVENANCE.json` dan bukti dengan jalur relatif terhadap direktori release.

Riwayat RC17 tetap disimpan apa adanya. Perubahan Studio statis dan MFA opsional setelah RC17 menggantikan asumsi lama tentang distribusi privat dan prasyarat panel. Periksa perilaku berikut pada commit kandidat dengan DynancaContractTest, PublicAccountJourneyTest, PaymentAuthorizationTest dan PortalDecisionsTest.

| Bagian | Perilaku saat ini | Lokasi implementasi |
|---|---|---|
| Akun | Login email dan sandi, dashboard Free sebelum email diverifikasi, MFA opsional, pemeriksaan hak staf, sesi dan kewajiban ganti sandi | routes, FortifyServiceProvider, tampilan auth |
| Otorisasi Studio | Satu origin Laravel, Premium aktif berdasarkan waktu UTC, shell privat no-store, validasi ulang /workspace/access, aset statis publik sesuai katalog | PremiumStudioController, PremiumEntitlement, routes/paperforma.php |
| Data pengguna | Pemrosesan lokal, IndexedDB, .pfproj, HTML dan PDF di perangkat. Tab yang kehilangan akses mempertahankan draf dengan opsi unduh | studio-source, public/portal/paid-session.js |
| Role | Role dan status dinormalisasi dari flag sebelumnya melalui kolom terhitung; policy dan transaksi melindungi Owner yang dapat memakai panel | database/migrations, OwnerAuthority, StaffAccountsController |
| Suspend dan hapus | Suspend memutus grant aktif/terjadwal, sesi dan tiket. Unsuspend mengembalikan akun Free. Hard delete menggunakan email yang diketik ulang, konfirmasi eksplisit dan alasan, dengan retensi ledger berpseudonim | StaffAccountsController, database/migrations, layanan rekonsiliasi |
| Pembayaran | Tiga rekening kontrak, dua kontak bantuan, snapshot, persetujuan manual melalui mutasi bank, idempotensi, masa 370 hari, kompensasi Owner terpisah | config/paperforma.php, pengendali pembayaran dan staf |
| Interaksi | Guard ringan pada konten homepage dan shell Premium memakai skrip yang sama. Form auth, checkout dan admin memakai interaksi native. Laravel melindungi shell walau JavaScript dimatikan | public/portal/interaction-guard-v2.js, PremiumStudioController |
| Migrasi dan restore | Migrasi menambah kolom/riwayat. SQLite role mapping serta restore MySQL ke database terpisah diuji. Rollback kode publik lama hanya dinilai baca-saja secara terisolasi | evidence/mysql, evidence/migration-restore.json, ROLLBACK_AND_DATA.md |

Distribusi RC17 aktif berasal dari `studio-source/dist`. `private/dist` adalah arsip immutable 186 berkas untuk verifier historis. Kedua direktori terletak di luar web root. Hanya worker penghentian cache yang boleh dikirim tanpa entitlement di jalur Studio. Salinan berkas ekspor di perangkat tak dapat ditarik kembali. Pada pergantian origin, pemilik berkas dapat memindahkan proyek melalui .pfproj.

Gitleaks memunculkan satu temuan pada source aplikasi. Nilainya adalah penanda revisi IndexedDB dari fixture RC13 yang digunakan untuk menguji konflik versi. Bukti kajian tersedia dalam `evidence/scans/review.json`. Pemindaian build Studio mendapati nol temuan. Gitleaks tidak membuktikan ketiadaan semua jenis rahasia.
