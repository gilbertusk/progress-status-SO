# Prototipe Papan Produksi JO — "Satu JO, Satu QR, Satu Papan"

Prototipe web untuk 4 layar utama: **Papan Produksi**, **Scan Operator**, **Input JO**, dan **Antrean Prioritas**.
Semua data adalah contoh dan hanya tersimpan di browser (localStorage). Belum ada server.

## Cara membuka

Pilihan 1: klik dua kali `index.html`.

Pilihan 2: buka lewat server lokal (disarankan, supaya beberapa tab bisa saling sinkron):

```powershell
python -m http.server 5173 --bind 127.0.0.1
```

Lalu buka http://127.0.0.1:5173.

## Alur demo (5 menit)

1. **Papan Produksi**: angka KPI sama dengan rancangan (10 JO aktif, 2 P1, 1 telat, 1 berhenti). Klik kartu untuk melihat detail. JO-0106 bertanda *Berisiko telat* karena antre di belakang JO P2 yang besar.
2. **Antrean Prioritas** (Flexo 1): baris merah = diperkirakan selesai setelah tanggal kirim. Centang *Penting* atau klik **UBAH URUTAN** (alasan wajib), lalu **TETAPKAN JADWAL HARI INI**.
3. **Scan Operator**: pilih operator. Ketik `JO-0106`: ditolak karena bukan gilirannya. Ketuk JO-0102: **SELESAI**, lalu isi hasil baik dan reject. Barang diarahkan ke Hot Cut 1.
4. **Input JO**: buat JO baru tanpa centang *Master sampel*. JO masuk kolom *Belum siap*. Klik kartunya di papan, centang *Master sampel*, dan JO otomatis masuk antrean.
5. Buka papan di tab kedua, lalu scan di tab pertama: papan ikut berubah (simulasi realtime).

Tombol **Reset data** mengembalikan data contoh. Tombol **Asumsi** menampilkan aturan yang belum dikonfirmasi.

## Asumsi yang perlu dikonfirmasi

| Topik | Asumsi di prototipe |
|---|---|
| Mendesak | Tanggal kirim ≤ 7 hari lagi (`AMBANG_MENDESAK_HARI` di `js/domain.js`) |
| Penting | Ikut pengajuan Sales sampai TL PPIC memutuskan di layar Antrean |
| Urutan otomatis | P1 → P4, lalu tanggal kirim terdekat |
| P1 menyela | Setelah jadwal ditetapkan, P1 baru masuk tepat setelah P1 yang ada (JO yang sedang jalan tidak dihentikan) |
| Mesin | Dipilih Admin PPIC per proses saat input JO |
| Estimasi | qty ÷ kapasitas mesin (angka contoh di `js/data.js`), 16 jam kerja/hari |
| Login operator | Pilih nama (pengganti NIK/PIN) |
| QR | Disimulasikan dengan mengetik No. JO; slip cetak berisi kotak QR kosong |
| PDF JO → No. JO | Nomor `JO…` di kanan atas (mis. `JO260101000000001`) |
| PDF JO → No. SO | Nomor besar di kepala (mis. `ABC01/0001`); nomor setelah nama customer (`001/ABC/JAN/26`) disimpan sebagai No. PO |
| PDF JO → Qty | Qty Produksi (10.560), bukan Qty SO (10.000) atau Qty BOM |
| PDF JO → Tanggal kirim | Dari keterangan, mis. "URGENT KIRIM 24 DES" (tahun mengikuti tanggal JO). Bila tidak ada, diisi manual |
| PDF JO → Penting | Keterangan memuat URGENT/PENTING/SEGERA |
| PDF JO → Alur | Spec finishing dipecah di `>>`; PACK diabaikan; mesin = mesin pertama untuk proses itu; QC ditambahkan bila tidak ada |
| PDF JO → Kesiapan | Tidak bisa diketahui dari PDF, tetap dicentang manual |

## Input JO dari PDF

Pemetaan field PDF JO (tabel di atas, baris "PDF JO →") sudah dikonfirmasi user pada 18 Des 2026.

Di layar **Input JO**, klik atau tarik file PDF JO ke kotak **Unggah PDF JO**. Isian terisi otomatis (ditandai biru), lalu Admin memeriksa dan menekan **SIMPAN & CETAK QR**. Data tambahan dari PDF (No. PO, kode item, ukuran, spec, keterangan, material/BOM) ikut tersimpan dan tampil di detail JO pada papan.

PDF dibaca langsung di browser tanpa library luar (`js/pdf-teks.js`), lalu ditafsirkan oleh `js/baca-jo.js` sesuai tata letak JO cetakan sistem. PDF hasil scan (gambar) belum bisa dibaca karena butuh OCR.

## Struktur

```
index.html
css/        dasar.css, papan.css, scan.css, form.css
js/domain.js        logika inti (prioritas, antrean, validasi scan) — tanpa DOM, dites
js/data.js          master mesin/operator/alasan + data contoh
js/konfigurasi.js   URL + anon key Supabase (kosong = mode demo)
js/sumber.js        sumber data: mode demo (localStorage) atau Supabase (RPC + realtime + login)
js/peta-supabase.js terjemahan baris database <-> data aplikasi — dites
js/store.js         penyimpanan localStorage + sinkron antar tab (mode demo)
js/vendor/          supabase-js 2.120.1 (MIT), disimpan lokal tanpa CDN
js/ui.js            utilitas DOM, format angka/tanggal, dialog, toast
js/pdf-teks.js      ambil teks + posisi dari PDF (tanpa library) — dites
js/baca-jo.js       tafsirkan teks PDF menjadi data JO — dites
js/layar/*.js       empat layar + impor-pdf.js (kotak unggah PDF) + masuk.js (login NIK + PIN)
tests/*.test.js      tes umum; tests/lokal/ (PDF JO asli + tesnya) hanya ada di komputer lokal
vercel.json, .vercelignore   konfigurasi deploy Vercel
```

## Tes

```powershell
npm test
```

## Menuju versi produksi

- Rencana: aplikasi di **Vercel**, database + login + realtime di **Supabase** (region Singapura).
- Rancangan database sudah ada di [docs/rancangan-database.md](docs/rancangan-database.md), dengan SQL di folder `supabase/` (sudah diuji). Aturan bisnis di `js/domain.js` sudah dipindah ke fungsi server.
- Aplikasi **sudah bisa tersambung ke Supabase**: isi `js/konfigurasi.js`, lalu login NIK + PIN, data bersama, dan realtime aktif. Langkah lengkap ada di [docs/panduan-supabase-vercel.md](docs/panduan-supabase-vercel.md).
- Belum ada: scan QR lewat kamera, cetak QR asli, unggah PDF asli ke Storage, dan mode offline untuk HP operator.
