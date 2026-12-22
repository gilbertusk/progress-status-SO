# Tracking JO dengan QR — "Satu JO, Satu QR, Satu Papan"

MVP untuk melacak posisi JO: Admin PPIC mencetak satu QR per JO, lalu TL tiap area men-scan **TERIMA** saat barang masuk dan **SERAH** saat barang selesai. Papan menampilkan posisi semua JO.

Tanpa konfigurasi, aplikasi berjalan dalam **mode demo**: data contoh, tersimpan di browser ini saja.

## Cara membuka

```powershell
python -m http.server 5173 --bind 127.0.0.1
```

Lalu buka http://127.0.0.1:5173.

## Alur

```
MENUNGGU --TERIMA--> DIKERJAKAN --SERAH + qty--> SELESAI  (lalu proses berikutnya MENUNGGU)
Plat -> Cetak/Tenun -> Finishing (bisa beberapa proses) -> QC -> Gudang
```

Coba di mode demo:

1. **Input JO**: isi manual atau unggah PDF, lalu simpan. Slip QR muncul.
2. **Scan TL Area**: pilih akun demo sekali (pengganti login NIK + PIN), lalu ketuk JO di daftar (simulasi scan QR). Tekan **TERIMA**, pilih mesin, lalu **SERAH** dan isi qty.
3. Ketik No. JO yang sedang di area lain: scan ditolak, dan penolakannya tercatat di riwayat JO.
4. **Papan Produksi**: ketuk kartu untuk melihat rute, riwayat, keputusan prioritas PPIC, dan mencetak ulang QR.

## Aturan yang dijaga

| Aturan | Detail |
|---|---|
| Peran | TL hanya di areanya sendiri; Master Account di semua area |
| Rute | JO hanya bisa di-scan di area langkah sekarang. Belum SERAH, tidak boleh pindah |
| Status | TERIMA hanya dari MENUNGGU; pilih mesin dan SERAH hanya dari DIKERJAKAN. Layar yang sudah basi (JO sudah pindah langkah) ditolak |
| Kesiapan | Material dan master sampel sebelum TERIMA pertama. Plat/film tidak dituntut di area Plat; SERAH di Plat menandainya siap |
| Qty | baik + reject ≤ qty yang diterima dari proses sebelumnya + 5%. Plat tidak dihitung pcs |
| Scan ganda | Aksi sama di area sama dalam 60 detik dihitung sekali |
| JO terkirim | Tidak bisa di-scan. SERAH di Gudang = terkirim |
| Log | Semua scan tercatat, termasuk yang ditolak beserta alasannya; tidak bisa diubah atau dihapus |

Asumsi yang disetujui sementara: SERAH harus penuh, scan per proses, toleransi qty 5%.

## Belum ada (Tahap 2 dan 3)

BERHENTI/LANJUT, Lapor masalah, KOREKSI, pembatalan JO, urutan antrean mesin, laporan, tarik JO dari ECOUNT, notifikasi, mode offline, unggah PDF asli ke Storage. Layar antrean versi prototipe masih ada di riwayat git (commit `abc9fe3`).

## Pemetaan PDF JO

| Topik | Aturan |
|---|---|
| PDF JO → No. JO | Nomor `JO…` di kanan atas (mis. `JO260101000000001`) |
| PDF JO → No. SO | Nomor besar di kepala (mis. `ABC01/0001`); nomor setelah nama customer (`001/ABC/JAN/26`) disimpan sebagai No. PO |
| PDF JO → Qty | Qty Produksi (10.560), bukan Qty SO (10.000) atau Qty BOM. Kalau Qty Produksi kosong: Qty SO |
| PDF JO → Beberapa ukuran | Semua item di semua halaman dibaca, qty dijumlahkan, dan dicocokkan dengan Grand Total. Satu JO tetap satu QR (dikonfirmasi user 22 Des 2026); rincian per ukuran tampil di detail JO |
| PDF JO → Tanggal kirim | Dari keterangan, mis. "URGENT KIRIM 24 DES" (tahun mengikuti tanggal JO). Bila tidak ada: Tanggal selesai produksi, dengan peringatan (asumsi) |
| PDF JO → Penting | Keterangan memuat URGENT/PENTING/SEGERA |
| PDF JO → Rute | Spec finishing dipecah di `>>`; PACK diabaikan; area Plat ditambahkan di awal bila ada Flexo/Screen; QC ditambahkan bila tidak ada |
| PDF JO → Kesiapan | Tidak bisa diketahui dari PDF, tetap dicentang manual |

## Input JO dari PDF

Pemetaan field PDF JO (tabel di atas) sudah dikonfirmasi pada 18 Des 2026, kecuali penambahan area Plat (22 Des 2026) yang masih asumsi.

Di layar **Input JO**, klik atau tarik file PDF JO ke kotak **Unggah PDF JO**. Isian terisi otomatis (ditandai biru), lalu Admin memeriksa dan menekan **SIMPAN & CETAK QR**. Data tambahan dari PDF (No. PO, kode item, ukuran, spec, keterangan, material/BOM) ikut tersimpan dan tampil di detail JO pada papan.

PDF dibaca langsung di browser tanpa library luar (`js/pdf-teks.js`), lalu ditafsirkan oleh `js/baca-jo.js` sesuai tata letak JO cetakan sistem. PDF hasil scan (gambar) belum bisa dibaca karena butuh OCR.

## Struktur

```
index.html
css/        dasar.css, papan.css, scan.css, form.css
js/domain.js        logika inti (rute, TERIMA/SERAH, qty, prioritas) — tanpa DOM, dites
js/data.js          master proses/mesin/TL + data contoh
js/qr.js            kode QR sebagai SVG — dites
js/konfigurasi.js   URL + anon key Supabase (kosong = mode demo)
js/sumber.js        sumber data: mode demo (localStorage) atau Supabase (RPC + realtime + login)
js/peta-supabase.js terjemahan baris database <-> data aplikasi — dites
js/store.js         penyimpanan localStorage + sinkron antar tab (mode demo)
js/vendor/          supabase-js 2.120.1 (MIT) dan qrcode.js (MIT, Kazuhiko Arase), disimpan lokal tanpa CDN
js/ui.js            utilitas DOM, format angka/tanggal, dialog, toast
js/pdf-teks.js      ambil teks + posisi dari PDF (tanpa library) — dites
js/baca-jo.js       tafsirkan teks PDF menjadi data JO — dites
js/layar/*.js       papan, scan, input, slip (QR), impor-pdf, masuk (login NIK + PIN)
tests/*.test.js      tes umum; tests/lokal/ (PDF JO asli + tesnya) hanya ada di komputer lokal
vercel.json, .vercelignore   konfigurasi deploy Vercel
```

## Tes

```powershell
npm test
```

## Menuju versi produksi

1. Pasang database dan akun: [docs/panduan-supabase-vercel.md](docs/panduan-supabase-vercel.md). Rancangannya di [docs/rancangan-database.md](docs/rancangan-database.md).
2. Tentukan alamat tetap aplikasi **sebelum** mencetak slip sungguhan, lalu isi `alamatAplikasi` di `js/konfigurasi.js`. QR berisi alamat itu dan tidak bisa berubah setelah dicetak.
3. Uji coba 2 minggu di satu jalur, dengan target ≥ 95% perpindahan ter-scan.
