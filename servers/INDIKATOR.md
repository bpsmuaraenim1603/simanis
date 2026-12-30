# Pemantauan IKU dan IKI Ketua Tim

1. Buka **IKU dan IKI** di atas **Manajemen Tim**. Pilih tahun, tambahkan IKU, lalu isi kode, tujuan, sasaran, indikator dan target persentase.
2. Pada tab **IKI Ketua Tim**, pilih IKU induk, tim dan isi IKI. Ketua mengikuti data tim. Admin dan Superadmin mengelola seluruh indikator. Ketua mengelola IKI timnya dan IKU buatannya selama belum dipakai tim lain.
3. Pada **Manajemen Tim → Kegiatan**, pilih satu IKI sesuai tim dan tahun tanggal mulai (WIB). IKU mengikuti IKI. Tautan pendaftaran membuka tab baru. Kembali ke formulir untuk memuat ulang pilihan.
4. Hubungkan kegiatan lama lewat Edit. Kegiatan tanpa IKI belum masuk perhitungan. Klik jumlah IKI pada tabel IKU untuk melihat rinciannya.

## Capaian tahunan

Capaian = jumlah kegiatan selesai dibagi jumlah seluruh kegiatan terhubung pada IKU × 100%. Tanpa kegiatan, persentase belum tersedia. Target persentase IKU diisi manual dan terpisah dari capaian otomatis.

Kegiatan selesai jika waktu akhir sudah tercapai, target sampel positif, dan jumlah sampel berstatus Selesai pada petugas mencapai atau melebihi target. Data pengawas tidak dihitung ulang. Kegiatan lintas tahun tetap mengikuti tahun mulai.

IKU yang memiliki IKI, IKI yang digunakan kegiatan, serta tim yang memiliki IKI tidak dapat dihapus. Pindahkan hubungan kegiatan ke IKI lain yang sesuai sebelum menghapus IKI. Selama masih digunakan, tim dan induk IKI terkunci.

## Aktivasi

Database terhubung sudah menerima tiga tabel. Jangan ulangi migrasi di sana. Untuk database lain yang belum memiliki tabel indikator, jalankan sekali dari direktori servers dengan akun migrasi yang berwenang.

```sh
npx prisma db execute --file prisma/indicators.sql --schema prisma/schema.prisma
```

RLS aktif pada tiga tabel. Gunakan koneksi server yang berwenang mengakses tabel tersebut. Dari servers jalankan `npx prisma generate` dan `npm run build -- surveyact`. Dari clients/user-ui jalankan `npm run build`. Rilis dan mulai ulang layanan surveyact serta antarmuka bersama karena formulir dan API kegiatan kini memerlukan IKI. Operasi GraphQL indikator memakai nama yang mengandung Survey agar Apollo memilih server kegiatan.

