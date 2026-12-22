# Rancangan Database Supabase — Papan Produksi JO

Rancangan ini memindahkan data prototipe dari localStorage browser ke database PostgreSQL di Supabase. Dengan begitu HP operator, layar Admin PPIC, dan TV papan memakai data yang sama dan berubah serentak (realtime).

File SQL ada di folder [`supabase/`](../supabase) dan sudah lulus uji di PostgreSQL 18:

| File | Isi |
|---|---|
| [`migrations/…0100_skema.sql`](../supabase/migrations/20261218000100_skema.sql) | Tabel, relasi, batasan data |
| [`migrations/…0200_logika.sql`](../supabase/migrations/20261218000200_logika.sql) | Aturan pabrik di server: prioritas, antrean, scan, input JO |
| [`migrations/…0300_akses.sql`](../supabase/migrations/20261218000300_akses.sql) | Hak akses per peran (RLS) dan realtime |
| [`migrations/…0400_storage.sql`](../supabase/migrations/20261218000400_storage.sql) | Tempat simpan file PDF JO asli |
| [`seed.sql`](../supabase/seed.sql) | Master proses, mesin, alasan berhenti |
| [`tests/`](../supabase/tests) | Uji otomatis (hak akses, input JO, scan, antrean) |

## 1. Diagram tabel

```mermaid
erDiagram
    profil ||--o{ jo : "dibuat_oleh"
    profil ||--o{ riwayat_scan : "operator"
    proses ||--o{ mesin : "punya"
    jo ||--|{ langkah : "alur proses"
    jo ||--o{ jo_material : "BOM dari PDF"
    jo ||--o{ riwayat_scan : "jejak scan"
    mesin ||--o{ langkah : "dikerjakan di"
    mesin ||--o{ antrean_tersimpan : "urutan per hari"
    mesin ||--o{ log_urutan : "alasan ubah urutan"

    profil {
        uuid id PK "akun Supabase Auth"
        text nik UK
        text nama
        enum peran "admin_ppic, tl_ppic, operator, gudang, sales"
        bool aktif
    }
    jo {
        text no_jo PK "JO260101000000001"
        text no_so "ABC01/0001"
        text customer
        text item
        int qty "Qty Produksi"
        date tgl_kirim
        bool penting_sales
        bool penting_tl "null = ikut Sales"
        bool siap_material
        bool siap_plat
        bool siap_sampel
        text no_po "dari PDF"
        text spec "dari PDF"
        text file_pdf "path Storage"
        timestamptz terkirim_at
    }
    langkah {
        text no_jo PK
        int urut PK "1..n, terakhir QC"
        text proses
        text mesin_id FK
        enum status "menunggu, jalan, berhenti, selesai"
        uuid operator_id
        bigint akumulasi_ms "durasi jalan"
        text alasan_berhenti
        int qty_baik
        int qty_reject
    }
    riwayat_scan {
        bigint id PK
        timestamptz at
        text no_jo FK
        enum aksi "mulai, berhenti, lanjut, selesai, kirim"
        text mesin_id "null = gudang"
        uuid operator_id
    }
    antrean_tersimpan {
        text mesin_id PK
        date tanggal PK
        text_arr urutan
        text_arr p1
        bool diubah_manual
        uuid ditetapkan_oleh
    }
    mesin {
        text id PK "flexo-1"
        text proses FK
        int kapasitas_per_jam
    }
```

Tabel lain: `pengaturan` (satu baris: batas mendesak 7 hari, 16 jam kerja, zona waktu Asia/Jakarta), `alasan_berhenti`, `jo_material`, `log_urutan`.

## 2. Keputusan rancangan

**Semua perubahan lewat fungsi di server, bukan tulis langsung ke tabel.** Aplikasi hanya boleh *membaca* tabel. Untuk mengubah data, aplikasi memanggil fungsi (RPC) yang memeriksa peran dan aturan pabrik lebih dulu. Jadi aturan seperti "belum scan SELESAI, barang tidak boleh pindah" tidak bisa diakali dari HP, walaupun seseorang mengutak-atik aplikasinya.

| Fungsi | Siapa | Padanan di prototipe |
|---|---|---|
| `buat_jo(data)` | Admin PPIC, TL PPIC | `tambahJo` + data PDF |
| `atur_kesiapan(no_jo, material/plat/sampel, ya/tidak)` | Admin PPIC, TL PPIC | `aturKesiapan` (Daftar Kejar) |
| `atur_penting_tl(no_jo, ya/tidak/null)` | TL PPIC | `aturPentingTL` |
| `scan_aksi(no_jo, stasiun, aksi, alasan, qty_baik, qty_reject)` | Operator (mesin), Gudang (`'gudang'`) | `cekScan` + `terapkanAksi` |
| `ubah_urutan(mesin, urutan, alasan)` | TL PPIC | `ubahUrutan` |
| `tetapkan_jadwal(mesin)` | TL PPIC | `tetapkanJadwal` |
| `antrean_mesin(mesin)` / view `v_antrean` | semua (baca) | `susunAntrean` |

**Aturan yang dijaga database sendiri** (tidak bergantung pada aplikasi):
- Mesin harus cocok dengan prosesnya (relasi `mesin_id + proses`).
- Satu mesin hanya bisa memegang satu JO yang JALAN/BERHENTI, termasuk bila dua operator menekan MULAI bersamaan.
- Status SELESAI wajib punya waktu dan qty, dengan hasil baik lebih dari 0. Status BERHENTI wajib punya alasan.
- No. JO selalu huruf besar dan unik.
- Riwayat scan dan log ubah urutan tidak bisa diubah atau dihapus dari aplikasi.
- Master data (proses, mesin, alasan berhenti) hanya bisa ditambah atau diubah, tidak dihapus. Mesin yang sudah tidak dipakai cukup dinonaktifkan. JO yang sedang di mesin itu tetap bisa diselesaikan, tetapi mesin tidak menerima MULAI baru.
- Nama zona waktu di `pengaturan` diperiksa, supaya salah ketik tidak membuat semua fungsi gagal.

**Hak akses per peran (RLS).**
- Semua akun aktif boleh melihat semua data, karena papan bersifat terbuka di pabrik. Sales bisa mengecek status SO/JO tapi tidak bisa mengubah apa pun.
- Pengunjung tanpa login tidak bisa melihat apa pun.
- Akun yang dinonaktifkan (`profil.aktif = false`) langsung kehilangan akses. Karyawan yang keluar sebaiknya dinonaktifkan, bukan dihapus, supaya riwayat scannya tetap utuh. Blokir juga akunnya di Supabase Auth.
- NIK tidak bisa dibaca sesama pengguna, karena NIK dipakai untuk login. Yang terlihat hanya nama dan peran.
- Hak bawaan Supabase dipersempit: pengguna tidak bisa menulis, menghapus, atau mengosongkan (TRUNCATE) tabel langsung. Tabel dan fungsi yang ditambahkan kelak juga tertutup secara bawaan.

**Realtime.** Tabel `jo`, `langkah`, `riwayat_scan`, dan `antrean_tersimpan` diumumkan lewat Supabase Realtime. Papan cukup berlangganan perubahan, tanpa perlu muat ulang. Realtime hanya mengirim isi baris yang *baru*, dan itu cukup untuk papan.

**Tanggal "hari ini"** dihitung di zona waktu Asia/Jakarta. Urutan manual hanya berlaku pada hari dibuat, sama seperti di prototipe.

**Login operator.** Disarankan memakai Supabase Auth dengan email buatan dari NIK (mis. `o01@pabrik.local`) dan PIN sebagai kata sandi. Supabase mensyaratkan kata sandi minimal 6 karakter, jadi PIN 6 digit. Akun dan peran dibuat oleh admin lewat dashboard Supabase, bukan dari aplikasi. Ini masih asumsi (lihat bagian 4).

## 3. Yang tetap dihitung di aplikasi

Hitungan untuk tampilan saja tetap memakai [`js/domain.js`](../js/domain.js), yaitu kolom papan, angka KPI, dan estimasi selesai/berisiko telat. Datanya dibaca dari database, dan tidak ada yang perlu dijaga ketat di sini. Aturan yang menentukan boleh/tidaknya sesuatu tetap diputuskan server.

Pembacaan PDF JO juga tetap di browser. File PDF aslinya bisa diunggah ke bucket privat `jo-pdf` dengan path `<tahun>/<No. JO>.pdf`.

## 4. Masih asumsi

| Topik | Di rancangan |
|---|---|
| Login operator | NIK + PIN 6 digit lewat Supabase Auth |
| TL PPIC boleh scan | Ya, sebagai cadangan bila operator berhalangan |
| Siapa yang membuat akun | Admin lewat dashboard Supabase |
| Batas mendesak, jam kerja | Disimpan di tabel `pengaturan`, bisa diubah TL PPIC tanpa ubah kode |
| Hapus/ubah JO yang salah input | Belum ada fungsinya. Perlu diputuskan siapa yang boleh dan kapan |
| Mode offline HP operator | Belum. Scan butuh koneksi internet |
| Qty hasil vs qty order | Hasil baik tidak dibatasi qty JO, karena qty produksi sudah termasuk lebihan setting |
| Siapa mengubah "penting" | Belum dicatat siapa dan kapan TL mengubahnya. Bisa ditambah bila perlu audit |

## 5. Cara memakai di Supabase

1. Buat proyek di supabase.com dan pilih region **Southeast Asia (Singapore)**.
2. Jalankan file migrasi berurutan (0100 → 0400), lalu `seed.sql`. Bisa lewat **SQL Editor** di dashboard, atau `supabase db push` bila memakai Supabase CLI.
3. Buat akun pengguna di **Authentication → Users**, lalu tambahkan barisnya ke tabel `profil` (NIK, nama, peran).
4. Aplikasi sudah siap tersambung: lihat [panduan-supabase-vercel.md](panduan-supabase-vercel.md).

## 6. Menjalankan uji database secara lokal

Butuh PostgreSQL 15 ke atas di komputer. Uji memakai tiruan kecil lingkungan Supabase (`tests/00_tiruan_supabase.sql`). **Jalankan hanya di database kosong khusus uji**, jangan di Supabase sungguhan.

```powershell
createdb uji_jo
psql -d uji_jo -v ON_ERROR_STOP=1 -f supabase/tests/00_tiruan_supabase.sql -f supabase/migrations/20261218000100_skema.sql -f supabase/migrations/20261218000200_logika.sql -f supabase/migrations/20261218000300_akses.sql -f supabase/seed.sql -f supabase/tests/10_uji_rancangan.sql
```

Bila semua benar, baris terakhir berbunyi `SEMUA UJI LULUS`.
