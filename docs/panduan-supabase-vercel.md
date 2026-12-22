# Panduan menyambungkan ke Supabase & deploy ke Vercel

Aplikasi punya dua mode, dipilih otomatis dari isi `js/konfigurasi.js`:

| Mode | Kapan | Data | Login |
|---|---|---|---|
| **Demo** | `supabaseUrl` & `supabaseAnonKey` kosong (bawaan) | data contoh di browser ini | tidak ada |
| **Supabase** | keduanya diisi | database bersama, realtime antar perangkat | NIK + PIN |

Logika layar sama di kedua mode. Di mode Supabase, setiap perubahan dikirim ke fungsi database
(RPC). Database menolak perubahan yang melanggar aturan, misalnya "belum SERAH tidak boleh pindah",
meskipun ada yang mencoba mengakalinya dari HP.

---

## Langkah 1 — Buat proyek Supabase

1. Daftar/masuk di supabase.com, lalu **New project**.
2. Region: **Southeast Asia (Singapore)**.
3. Simpan *database password* di tempat aman. Password ini tidak dipakai aplikasi.

## Langkah 2 — Pasang database

Buka **SQL Editor**, lalu jalankan isi file berikut **berurutan**, satu per satu:

1. `supabase/migrations/20261218000100_skema.sql`
2. `supabase/migrations/20261218000200_logika.sql`
3. `supabase/migrations/20261218000300_akses.sql`
4. `supabase/migrations/20261218000400_storage.sql`
5. `supabase/seed.sql` (master proses dan 10 mesin — sesuaikan dengan pabrik)

> File `0400_storage.sql` belum pernah diuji di Supabase sungguhan. Kalau muncul galat di file itu,
> catat pesannya. Aplikasi tetap jalan tanpa file ini (PDF asli belum diunggah ke server).

## Langkah 3 — Atur login

1. **Authentication → Sign In / Providers → Email**: pastikan Email aktif.
2. **Matikan pendaftaran mandiri**: di **Authentication → Sign In / Providers**, nonaktifkan
   *Allow new users to sign up*. Akun hanya dibuat oleh admin.
3. Panjang password minimal biarkan **6** (PIN 6 digit).

## Langkah 4 — Buat akun pengguna

Login memakai **NIK + PIN**. Di Supabase, akunnya dibuat sebagai email `<nik>@pabrik.local`
(huruf kecil) dengan PIN sebagai password.

Untuk tiap orang:

1. **Authentication → Users → Add user → Create new user**
   - Email: mis. `t01@pabrik.local`
   - Password: PIN 6 digit
   - Centang **Auto Confirm User**
2. Daftarkan perannya di **SQL Editor**:

```sql
insert into profil (id, nik, nama, peran, area)
select id, 'T01', 'Andi', 'tl_area', '{cetak}' from auth.users where email = 't01@pabrik.local';
```

Peran yang tersedia:

| Peran | Untuk | `area` |
|---|---|---|
| `tl_area` | TL area: TERIMA, pilih mesin, SERAH | wajib, boleh lebih dari satu: `plat`, `cetak`, `finishing`, `qc`, `gudang` |
| `admin_ppic` | input JO, cetak QR, kesiapan, rute | `'{}'` |
| `ppic` | keputusan prioritas | `'{}'` |
| `master` | semua hak | `'{}'` |
| `lihat` | Sales, CS, manajemen, TV papan | `'{}'` |

TL pengganti: `update profil set area = '{cetak,finishing}' where nik = 'T01';`

Akun yang belum punya baris `profil` tidak bisa masuk. Untuk menonaktifkan seseorang:

```sql
update profil set aktif = false where nik = 'T01';
```

Orang itu langsung dikeluarkan saat aplikasinya memuat data berikutnya.

## Langkah 5 — Isi konfigurasi aplikasi

Di dashboard Supabase: **Project Settings → API** (atau **API Keys**). Salin:

- **Project URL** → `supabaseUrl`
- kunci **anon / publishable** → `supabaseAnonKey`

Lalu isi `js/konfigurasi.js`:

```js
window.KONFIGURASI = Object.freeze({
  supabaseUrl: 'https://xxxxxxxx.supabase.co',
  supabaseAnonKey: 'eyJ…',
  domainEmailNik: 'pabrik.local',
  alamatAplikasi: 'https://alamat-tetap-anda/',
});
```

> `alamatAplikasi` dicetak di dalam QR. Tentukan domain tetap dulu sebelum mencetak slip sungguhan,
> karena QR yang sudah ditempel tidak ikut berubah kalau alamatnya pindah.

> **Jangan pernah** memakai kunci `service_role` / `secret` di file ini. Kunci itu melewati semua
> pengamanan database. Kunci anon aman ditaruh di browser karena aksesnya dijaga RLS.

Coba di komputer sendiri dulu (`python -m http.server 5173 --bind 127.0.0.1`), lalu masuk dengan
salah satu akun.

## Langkah 6 — Deploy ke Vercel

1. Simpan folder proyek ke repositori GitHub (atau pakai `vercel` CLI langsung dari folder ini).
2. Di vercel.com: **Add New → Project**, lalu pilih repositori itu.
   - Framework Preset: **Other**
   - Build Command: kosong. Output Directory: kosong (root).
3. Region fungsi tidak berpengaruh (aplikasi ini statis), tapi Vercel tetap menyajikannya lewat CDN terdekat.
4. Deploy. Setelah itu, setiap perubahan di repositori otomatis ter-deploy.

Yang sudah disiapkan di proyek:

- `vercel.json`: header keamanan (CSP hanya mengizinkan server sendiri dan `*.supabase.co`),
  serta `index.html` dan `js/konfigurasi.js` tidak di-cache supaya perubahan langsung terlihat.
- `.vercelignore`: folder `tests/`, `supabase/`, `docs/` tidak ikut diunggah.

> Kalau nanti Supabase memakai domain sendiri (bukan `*.supabase.co`), tambahkan domain itu di
> `connect-src` pada `vercel.json`.

**Biaya:** paket Hobby Vercel hanya untuk penggunaan non-komersial. Untuk perusahaan, pakai paket Pro.
Proyek Supabase gratis dijeda setelah 7 hari tidak dipakai. Cek harga terbaru di situs masing-masing.

---

## Batasan saat ini

- Papan memuat JO yang belum terkirim + yang terkirim 30 hari terakhir (maks. 2.000 JO),
  dan 500 scan terakhir.
- Setiap perubahan dari perangkat lain membuat aplikasi memuat ulang data (bukan per baris).
  Cukup untuk puluhan perangkat. Kalau nanti terasa lambat, bisa dioptimalkan.
- Belum ada mode offline. Saat internet putus, scan gagal dengan pesan jelas dan perlu diulang.
- Tanggal "hari ini" di database memakai WIB (Asia/Jakarta).
- File PDF asli belum diunggah ke Storage. Hanya data hasil bacaannya yang disimpan.
