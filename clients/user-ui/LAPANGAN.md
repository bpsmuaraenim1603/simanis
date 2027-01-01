# SIMANIS · Ruang lapangan

## Sebelum berangkat

1. Masuk saat online dari perangkat pribadi dengan peramban biasa. Gunakan HTTPS atau localhost. Hindari tab privat.
2. Buka detail blok di Penugasan Petugas atau Pengawas. Tekan **Siapkan blok offline**. Buat PIN perangkat 6–12 angka dan simpan dengan aman. PIN tidak dapat dipulihkan.
3. Tekan **Simpan blok di perangkat**. Tunggu pesan blok siap. Ulangi untuk setiap blok yang diperlukan.
4. Buka **Ruang lapangan** dan tandai alamat `/lapangan` sebagai favorit. Uji dengan menutup tab, mematikan jaringan dan membuka kembali favorit. Pastikan semua blok terlihat setelah membuka PIN.

## Di lapangan

- Gunakan **Ruang lapangan** untuk bekerja ketika koneksi berisiko putus. Tombol simpan pada halaman online biasa tetap memerlukan jaringan.
- Petugas memilih blok, mengisi sampel atau menambah sampel listing, mengonfirmasi koordinat, melampirkan foto sesuai kebijakan kegiatan dan menekan **Simpan ke antrean**. Pastikan ada pesan tersimpan sebelum menutup tab. Isian yang belum disimpan bisa hilang.
- Foto harus memiliki metadata tanggal hari pengisian. Bila tanggal tidak terbaca, ambil foto baru dengan kamera yang menyimpan tanggal. Foto dikompresi sebelum disimpan. GPS dapat memerlukan waktu atau izin lokasi. Koordinat juga bisa dimasukkan manual.
- Pengawas hanya membaca salinan detail. Persetujuan dan penolakan dilakukan di panel Pengawas saat online. Foto lama dan peta tidak diunduh ke salinan.
- Gunakan **Kunci** sebelum meninggalkan perangkat. Jangan hapus data situs, mencopot peramban, atau memakai fitur pembersihan penyimpanan selama masih ada antrean. Peramban dapat membuang data saat ruang perangkat menipis.

## Saat jaringan pulih

1. Pastikan masih masuk ke SIMANIS dengan akun yang sama. Buka kembali Ruang lapangan dan masukkan PIN jika tab sudah ditutup. Biarkan halaman terbuka. Pengiriman berjalan satu per satu dengan jeda bertambah saat koneksi bermasalah. **Kirim sekarang** memicu percobaan langsung.
2. Untuk **Perlu diperiksa**, buka rincian dan bandingkan dengan data online. Salin foto serta catat jawaban sebelum membuang isian lokal. Jika versi sampel berubah, pengiriman ulang tidak menimpa perubahan server. Periksa penugasan dan koordinasikan dengan Pengawas sebelum mengisi ulang.
3. Periksa antrean kosong serta status sampel online. Siapkan ulang blok untuk memperbarui salinan. Setelah pekerjaan tuntas gunakan **Hapus salinan perangkat** untuk menghapus seluruh blok dan PIN lokal akun tersebut. Keluar dari sesi online saja tidak menghapus salinan.

## Penerapan

- Bangun ulang dan mulai ulang layanan surveyact dahulu, kemudian user-ui. Tidak ada migrasi basis data untuk fitur ini.
- Pastikan domain HTTPS yang sama menyajikan `/field-sw.js` sebagai JavaScript dari folder public, `/lapangan` sebagai HTML publik tanpa data pribadi, dan berkas `/_next/static/`. Jangan arahkan dua URL pertama ke login. Hindari cache jangka panjang untuk skrip service worker dan HTML. Untuk Next standalone sertakan public dan .next/static dalam paket deploy.
- Pastikan variabel NEXT_PUBLIC_USER_SERVER_URI dan NEXT_PUBLIC_SURVEYACT_SERVER_URI pada saat build menunjuk ke API HTTPS yang dapat diakses dari perangkat lapangan.
- Setelah rilis baru, sinkronkan antrean lama dahulu lalu siapkan ulang blok. Lakukan uji perangkat dan beban bertahap di lingkungan uji sebelum penggunaan massal.

## Pemasangan di HP

Gunakan alamat HTTPS SIMANIS. Pada layar di bawah 768 piksel, pengguna yang berhak membuka panel Petugas atau Pengawas memiliki navigasi bawah. Pilih **Pasang** untuk membuka permintaan pemasangan jika didukung, atau membaca petunjuk.

- Android dengan Chrome — buka menu lalu pilih Pasang aplikasi atau Tambahkan ke layar utama.
- iPhone dengan Safari — buka Bagikan, lalu Tambahkan ke Layar Utama.
- Buka SIMANIS dari ikon baru dan login saat online. Siapkan blok di dalam aplikasi yang terpasang, karena penyimpanan browser bisa terpisah. Jangan menghapus aplikasi selagi masih memiliki antrean.
- Indikator jaringan mengikuti status koneksi perangkat. Selalu periksa jumlah antrean dan status terkirim sebelum menutup aplikasi, terutama jika sinyal lemah.

Untuk deployment, pastikan file public/manifest.webmanifest serta simanis-180.png, simanis-192.png dan simanis-512.png ikut terpasang. Pertahankan nama domain dan cakupan aplikasi di root agar penyimpanan perangkat tetap dapat digunakan.
