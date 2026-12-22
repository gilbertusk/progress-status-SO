# Rancangan Database Supabase — Tracking JO dengan QR

HP TL, layar Admin PPIC, dan TV papan memakai data yang sama dan berubah serentak (realtime).
SQL ada di folder [`supabase/`](../supabase) dan lulus uji di PostgreSQL 18, kecuali `0400_storage.sql` yang butuh Supabase sungguhan.

| File | Isi |
|---|---|
| [`…0100_skema.sql`](../supabase/migrations/20261218000100_skema.sql) | Tabel, relasi, batasan data, kode QR acak |
| [`…0200_logika.sql`](../supabase/migrations/20261218000200_logika.sql) | Aturan pabrik di server: input JO, kesiapan, scan |
| [`…0300_akses.sql`](../supabase/migrations/20261218000300_akses.sql) | Hak akses per peran (RLS) dan realtime |
| [`…0400_storage.sql`](../supabase/migrations/20261218000400_storage.sql) | Tempat simpan file PDF JO asli |
| [`seed.sql`](../supabase/seed.sql) | Master proses dan mesin (angka kapasitas = contoh) |
| [`tests/`](../supabase/tests) | Uji otomatis |

## 1. Diagram tabel

```mermaid
erDiagram
    jo ||--|{ langkah : "rute"
    jo ||--o{ scan_event : "jejak scan"
    jo ||--o{ jo_item : "rincian ukuran dari PDF"
    jo ||--o{ jo_material : "BOM dari PDF"
    proses ||--o{ mesin : "punya"
    proses ||--o{ langkah : "area dari proses"
    profil ||--o{ scan_event : "pelaku"

    jo {
        text no_jo PK
        text kode_qr UK "6 karakter acak"
        text no_so
        text customer
        int qty
        date tgl_kirim
        bool penting_sales
        bool penting_ppic "null = ikut Sales"
        bool siap_material
        bool siap_plat
        bool siap_sampel
        timestamptz terkirim_at
    }
    langkah {
        text no_jo PK
        int urut PK "terakhir Gudang"
        text proses FK
        enum status "menunggu, dikerjakan, selesai"
        text_arr mesin_ids "boleh beberapa mesin"
        uuid diterima_oleh
        timestamptz diterima_at
        uuid diserahkan_oleh
        timestamptz selesai_at
        int qty_baik
        int qty_reject
    }
    scan_event {
        bigint id PK
        timestamptz at "jam server"
        text no_jo "null = kode tidak dikenal"
        text kode
        enum area
        enum aksi "cek, terima, mesin, serah"
        uuid oleh
        bool ditolak
        text alasan
    }
    profil {
        uuid id PK "akun Supabase Auth"
        text nik UK
        text nama
        enum peran
        enum_arr area "area TL"
        bool aktif
    }
    proses {
        text nama PK
        enum tahap "plat, cetak, finishing, qc, gudang"
    }
    mesin {
        text id PK
        text proses FK
        bool aktif
    }
```

`pengaturan` (satu baris): toleransi qty 5%, scan ganda 60 detik, zona waktu Asia/Jakarta.

## 2. Keputusan rancangan

**Semua perubahan lewat fungsi server.** Aplikasi hanya boleh membaca tabel, jadi aturan tidak bisa diakali dari HP.

| Fungsi | Siapa |
|---|---|
| `scan_jo(kode, area, aksi, mesin, qty_baik, qty_reject)` | TL di areanya, Master |
| `buat_jo(data)`, `atur_kesiapan(no_jo, kunci, nilai)` | Admin PPIC, Master |
| `atur_penting(no_jo, nilai)` | PPIC, Master |

**Penolakan scan dikembalikan sebagai jawaban, bukan galat.** `scan_jo` menjawab `{ok, pesan, duplikat}`. Kalau penolakan dilempar sebagai galat, database membatalkan seluruh transaksi, termasuk catatan penolakannya.

**Dua HP men-scan JO yang sama bersamaan** diproses bergantian (baris JO dikunci). Hanya satu yang tercatat, sisanya dianggap scan ganda.

**Log scan** dijaga trigger: tidak bisa diubah, dihapus, atau dikosongkan, termasuk dari SQL Editor. JO yang sudah pernah di-scan karena itu juga tidak bisa dihapus.

**Kode QR bukan pengaman.** Orang yang memindai QR tetap harus login dan punya hak di area itu.

**Hak baca.** Semua akun aktif boleh melihat semua JO. Tanpa login tidak ada yang terbaca. NIK tidak terlihat oleh sesama pengguna.

**TL pengganti:** tambahkan areanya di `profil.area` milik orang yang menggantikan.

## 3. Yang tetap dihitung di aplikasi

Kolom papan, KPI, dan prioritas P1–P4 dihitung [`js/domain.js`](../js/domain.js) karena hanya untuk tampilan. `js/domain.js` juga memuat aturan scan yang sama untuk mode demo dan untuk menampilkan tombol yang tepat. Kalau aturan berubah, ubah di kedua tempat.

## 4. Belum ada

BERHENTI/LANJUT, KOREKSI, pembatalan JO, serah sebagian, Lapor masalah, mode offline.

## 5. Menjalankan uji database

Butuh PostgreSQL 15 ke atas. **Jalankan hanya di database kosong khusus uji.**

```powershell
createdb uji_jo
psql -d uji_jo -v ON_ERROR_STOP=1 -f supabase/tests/00_tiruan_supabase.sql -f supabase/migrations/20261218000100_skema.sql -f supabase/migrations/20261218000200_logika.sql -f supabase/migrations/20261218000300_akses.sql -f supabase/seed.sql -f supabase/tests/10_uji_rancangan.sql
```

Bila semua benar, baris terakhir berbunyi `SEMUA UJI LULUS`.
