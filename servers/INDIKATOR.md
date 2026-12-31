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


## IKI Pegawai

Pilih tahun lalu buka **IKI Ketua Tim**. Klik jumlah IKI Pegawai di baris yang sesuai, lalu **Tambah IKI Pegawai**. Pilih akun dengan kategori utama Pegawai Organik dan isi nama indikator. Dari tab **IKI Pegawai** Anda juga bisa langsung memilih IKI Ketua Tim. Admin dan Superadmin dapat mengelola semua tim. Ketua hanya dapat mengelola timnya.

Satu pegawai memiliki satu indikator per IKI Ketua Tim. Semua penugasan pegawai di kegiatan terkait masuk otomatis, termasuk saat menjadi Petugas. Beberapa blok pada kegiatan sama tetap dihitung satu kali. Penilaian selesai mengikuti pencapaian seluruh kegiatan. Klik persentase untuk melihat rinciannya. Tanda — berarti belum ada kegiatan yang bisa dihitung.

IKU menghitung semua kegiatan di bawahnya. IKI Ketua Tim menghitung kegiatan yang terhubung langsung. IKI Pegawai hanya menghitung kegiatan yang diikuti pegawai itu. Jika kategori utama akun berubah dari Pegawai Organik, catatan indikator tetap ada tetapi kegiatan tidak lagi dihitung. Menghapus IKI Pegawai tidak menghapus kegiatan atau penugasan. Pindahkan atau hapus IKI Pegawai sebelum menghapus IKI Ketua Tim yang menaunginya.

Database yang terhubung sudah memiliki tabel EmployeeIki. Untuk instalasi lain, periksa apakah tabel ini sudah ada. Jika belum, setelah tiga tabel awal tersedia, jalankan sekali dari servers sebelum regenerasi Prisma dan build.

```sh
npx prisma db execute --file prisma/employee-iki.sql --schema prisma/schema.prisma
```

## Unggah Excel per tahun

Pilih tahun pada halaman IKU dan IKI. Unduh template dari masing-masing tab sesuai urutan berikut. Setelah data induk tersimpan, unduh template tingkat berikutnya agar daftar pilihannya mutakhir.

1. **IKU** — isi kode, target capaian (misalnya 95), tujuan, sasaran kegiatan, dan indikator kinerja.
2. **IKI Ketua Tim** — pilih kode dari Master IKU dan tim dari Master Tim, lalu isi nama IKI Ketua Tim.
3. **IKI Pegawai** — pilih kode dari Master IKU, IKI yang seinduk dari Master IKI Ketua Tim, dan pegawai dari Master Pegawai. Isi nama IKI Pegawai. Hanya akun dengan kategori utama Pegawai Organik tersedia.

Isi lembar pertama pada baris 4–503. Gunakan daftar pilihan atau salin nilai kolom pertama master terkait. Lembar master hanya referensi. Jangan mengubah nama lembar atau judul kolom. Gunakan nilai biasa tanpa rumus. Simpan sebagai .xlsx maksimal 5 MB. Pisahkan unggahan jika isi teks terlalu panjang.

Klik **Unggah Excel**, periksa pratinjau, lalu klik **Simpan**. Kesalahan atau duplikat membatalkan seluruh unggahan. Unggahan hanya menambahkan data. Gunakan Edit untuk mengubah data yang sudah ada. Daftar master mengikuti tahun dan hak akses saat pengunduhan. Server memeriksa ulang hubungan sebelum menyimpan.

