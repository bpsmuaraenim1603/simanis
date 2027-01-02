# SIMANIS · Ruang lapangan

## Sebelum berangkat

1. Masuk saat online dari perangkat pribadi dengan peramban biasa. Gunakan HTTPS atau localhost. Hindari tab privat.
2. Masuk atau buka SIMANIS saat online. Penugasan aktif diunduh otomatis per 10 blok sesuai akun petugas dan pengawas. Saat jaringan kembali, unduhan diulang tanpa menimpa blok yang masih memiliki antrean. Gunakan perangkat pribadi dengan kunci layar. Orang yang memakai sesi SIMANIS aktif juga dapat mengakses salinannya.
3. Buka **Lapangan** dari navigasi. Pastikan blok tersedia, lalu uji buka kembali tanpa jaringan. Salinan lama memerlukan PIN lama sekali untuk migrasi. Sesudah migrasi tidak ada PIN tambahan.

## Di lapangan

- Gunakan **Ruang lapangan** untuk bekerja ketika koneksi berisiko putus. Tombol simpan pada halaman online biasa tetap memerlukan jaringan.
- Petugas memilih blok, mengisi sampel atau menambah sampel listing, mengonfirmasi koordinat, melampirkan foto sesuai kebijakan kegiatan dan menekan **Simpan ke antrean**. Pastikan ada pesan tersimpan sebelum menutup tab. Isian yang belum disimpan bisa hilang.
- Foto harus memiliki metadata tanggal hari pengisian. Bila tanggal tidak terbaca, ambil foto baru dengan kamera yang menyimpan tanggal. Foto dikompresi sebelum disimpan. GPS dapat memerlukan waktu atau izin lokasi. Koordinat juga bisa dimasukkan manual.
- Pengawas hanya membaca salinan detail. Persetujuan dan penolakan dilakukan di panel Pengawas saat online. Foto lama dan peta tidak diunduh ke salinan.
- Gunakan **Kunci** sebelum meninggalkan perangkat. Jangan hapus data situs, mencopot peramban, atau memakai fitur pembersihan penyimpanan selama masih ada antrean. Peramban dapat membuang data saat ruang perangkat menipis.

## Saat jaringan pulih

1. Pastikan masih masuk ke SIMANIS dengan akun yang sama. Semua halaman setelah login dapat mengirim antrean. Jika aplikasi tertutup, pengiriman bergantung pada Background Sync, Cookie Store, dan izin perangkat. Jika belum terkirim, buka kembali SIMANIS saat online dengan akun yang sama. Pengiriman berjalan satu per satu dengan jeda bertambah saat koneksi bermasalah. **Kirim sekarang** memicu percobaan langsung.
2. Untuk **Perlu diperiksa**, buka rincian dan bandingkan dengan data online. Salin foto serta catat jawaban sebelum membuang isian lokal. Jika versi sampel berubah, pengiriman ulang tidak menimpa perubahan server. Periksa penugasan dan koordinasikan dengan Pengawas sebelum mengisi ulang.
3. Periksa antrean kosong serta status sampel online. Buka lagi Ruang lapangan untuk memperbarui salinan. Setelah pekerjaan tuntas gunakan **Hapus salinan perangkat** untuk menghapus seluruh blok lokal akun tersebut. Keluar dari sesi online saja tidak menghapus salinan.

## Penerapan

- Bangun ulang dan mulai ulang layanan surveyact dahulu, kemudian user-ui. Tidak ada migrasi basis data untuk fitur ini.
- Pastikan domain HTTPS yang sama menyajikan `/field-sw.js` dan `/field-queue.js` (dibuat oleh `npm run build`) sebagai JavaScript dari folder public, `/lapangan` sebagai HTML publik tanpa data pribadi, dan berkas `/_next/static/`. Jangan arahkan URL tersebut ke login. Hindari cache jangka panjang untuk skrip service worker dan HTML. Untuk Next standalone sertakan public dan .next/static dalam paket deploy.
- Pastikan variabel NEXT_PUBLIC_USER_SERVER_URI dan NEXT_PUBLIC_SURVEYACT_SERVER_URI pada saat build menunjuk ke API HTTPS yang dapat diakses dari perangkat lapangan.
- Setelah rilis baru, sinkronkan antrean lama dahulu lalu buka ulang Ruang lapangan. Lakukan uji perangkat dan beban bertahap di lingkungan uji sebelum penggunaan massal.

## Pemasangan di HP

Gunakan alamat HTTPS SIMANIS. Pada layar di bawah 768 piksel, pengguna yang berhak membuka panel Petugas atau Pengawas memiliki navigasi bawah. Pilih **Pasang** untuk membuka permintaan pemasangan jika didukung, atau membaca petunjuk.

- Android dengan Chrome — buka menu lalu pilih Pasang aplikasi atau Tambahkan ke layar utama.
- iPhone dengan Safari — buka Bagikan, lalu Tambahkan ke Layar Utama.
- Buka SIMANIS dari ikon baru dan login saat online. Pastikan blok sudah tersimpan di Ruang lapangan aplikasi terpasang, karena penyimpanan browser bisa terpisah. Jangan menghapus aplikasi selagi masih memiliki antrean.
- Indikator jaringan mengikuti status koneksi perangkat. Selalu periksa jumlah antrean dan status terkirim sebelum menutup aplikasi, terutama jika sinyal lemah.

Untuk deployment, pastikan file public/manifest.webmanifest serta simanis-180.png, simanis-192.png dan simanis-512.png ikut terpasang. Pertahankan nama domain dan cakupan aplikasi di root agar penyimpanan perangkat tetap dapat digunakan.
