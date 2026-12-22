'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { ekstrakTeks } = require('../js/pdf-teks.js');
const BacaJo = require('../js/baca-jo.js');
const { PROSES } = require('../js/data.js');

describe('ekstrakTeks', () => {
  it('menolak file yang bukan PDF', async () => {
    await assert.rejects(() => ekstrakTeks(new TextEncoder().encode('bukan pdf')), /bukan PDF/);
  });

  it('menolak file kosong', async () => {
    await assert.rejects(() => ekstrakTeks(new Uint8Array()), /kosong/);
  });
});

describe('ekstrakTeks pada PDF rusak atau aneh', () => {
  const pdf = (...objek) => new TextEncoder().encode(`%PDF-1.4\n${objek.join('\n')}\n%%EOF`);
  const katalog = (kids) => [
    '1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj',
    `2 0 obj <</Type /Pages /Kids [${kids}] /Count 2>> endobj`,
  ];
  const halaman = (n, konten) => `${n} 0 obj <</Type /Page /MediaBox [0 0 200 200] /Contents ${konten} 0 R>> endobj`;
  const stream = (n, isi, panjang = isi.length) => `${n} 0 obj <</Length ${panjang}>> stream\n${isi}\nendstream endobj`;
  const teksHalaman = (h) => h.item.map((i) => i.teks).join('|');

  it('string hex tanpa penutup tidak membuat macet', async () => {
    const hasil = await ekstrakTeks(pdf(...katalog('3 0 R'), halaman(3, 4), stream(4, 'BT <414243 Tj ET')));
    assert.equal(hasil.length, 1);
  });

  it('stream tanpa /Length yang benar dan tanpa endstream tidak membuat macet', async () => {
    const rusak = new TextEncoder().encode('%PDF-1.4\n1 0 obj <</Type /Page /Contents 2 0 R>> endobj\n2 0 obj <</Length 9 0 R>> stream\nBT (a) Tj ET');
    const hasil = await ekstrakTeks(rusak);
    assert.equal(hasil.length, 1);
  });

  it('/Length yang salah tetap memotong stream di endstream', async () => {
    const hasil = await ekstrakTeks(pdf(...katalog('3 0 R'), halaman(3, 4), stream(4, 'BT 1 0 0 1 5 5 Tm (Halo) Tj ET', 99999)));
    assert.equal(teksHalaman(hasil[0]), 'Halo');
  });

  it('membaca semua halaman sesuai urutan /Kids, bukan nomor objek', async () => {
    const isi = pdf(...katalog('5 0 R 3 0 R'), halaman(3, 4), stream(4, 'BT (dua) Tj ET'), halaman(5, 6), stream(6, 'BT (satu) Tj ET'));
    assert.deepEqual((await ekstrakTeks(isi)).map(teksHalaman), ['satu', 'dua']);
    assert.deepEqual((await ekstrakTeks(isi, { maksHalaman: 1 })).map(teksHalaman), ['satu']);
  });

  it('escape literal: backslash di akhir dan sambungan baris tidak menambah teks', async () => {
    const hasil = await ekstrakTeks(pdf(...katalog('3 0 R'), halaman(3, 4), stream(4, 'BT (ab\\\ncd) Tj (x\\)y) Tj (z\\')));
    assert.ok(!teksHalaman(hasil[0]).includes('undefined'));
    assert.match(teksHalaman(hasil[0]), /^abcd\|x\)y/);
  });

  it('operan yang salah jenis atau kurang dilewati tanpa galat', async () => {
    const hasil = await ekstrakTeks(pdf(...katalog('3 0 R'), halaman(3, 4), stream(4, 'BT 5 Tm 12 Tj [1 2] Tj (ok) Tj ET')));
    assert.ok(hasil[0].item.every((i) => typeof i.teks === 'string' && Number.isFinite(i.x) && Number.isFinite(i.y)));
    assert.equal(teksHalaman(hasil[0]), 'ok');
  });
});

describe('aturan baca', () => {
  it('memetakan nama proses dari spec', () => {
    assert.equal(BacaJo.petaProses('FLEXO PRINT CYLINDER 52'), 'Flexo');
    assert.equal(BacaJo.petaProses('HOT CUT'), 'Hot Cut');
    assert.equal(BacaJo.petaProses('HOTCUT'), 'Hot Cut');
    assert.equal(BacaJo.petaProses('PACK'), BacaJo.ABAIKAN);
    assert.equal(BacaJo.petaProses('EMBOSS'), null);
  });

  it('alur tanpa QC di akhir ditambah QC dan diberi peringatan', () => {
    const { langkah, peringatan } = BacaJo.alurDariSpec('WOVEN >> LASER', PROSES);
    assert.deepEqual(langkah.map((l) => l.proses), ['Woven', 'Laser', 'QC']);
    assert.ok(peringatan.some((p) => /QC/.test(p)));
  });

  it('area Plat ditambahkan hanya untuk proses cetak yang butuh plat, dan tidak dua kali', () => {
    const rute = (spec) => BacaJo.alurDariSpec(spec, PROSES).langkah.map((l) => l.proses);
    assert.deepEqual(rute('FLEXO PRINT CYLINDER 52 >> SLITTING >> HOTCUT >> QC >> PACK'), ['Plat', 'Flexo', 'Slitting', 'Hot Cut', 'QC']);
    assert.deepEqual(rute('PLAT >> FLEXO >> QC'), ['Plat', 'Flexo', 'QC']);
    assert.deepEqual(rute('DTF >> QC'), ['DTF', 'QC']);
  });

  it('proses yang tidak dikenal masuk peringatan', () => {
    const { langkah, peringatan } = BacaJo.alurDariSpec('FLEXO >> EMBOSS >> QC', PROSES);
    assert.deepEqual(langkah.map((l) => l.proses), ['Plat', 'Flexo', 'QC']);
    assert.ok(peringatan.some((p) => /EMBOSS/.test(p)));
  });

  it('tanggal kirim dari keterangan, termasuk lewat tahun', () => {
    assert.equal(BacaJo.tanggalKirimDariCatatan('URGENT KIRIM 24 DES NO DELAY', '2026-12-17'), '2026-12-24');
    assert.equal(BacaJo.tanggalKirimDariCatatan('KIRIM 3 JAN', '2026-12-28'), '2027-01-03');
    assert.equal(BacaJo.tanggalKirimDariCatatan('KIRIM TGL 05/01/2027', '2026-12-28'), '2027-01-05');
    assert.equal(BacaJo.tanggalKirimDariCatatan('TANPA TANGGAL', '2026-12-28'), null);
    assert.equal(BacaJo.tanggalKirimDariCatatan('KIRIM 2 PCS 24 DES', '2026-12-17'), '2026-12-24');
  });

  it('angka format Indonesia', () => {
    assert.equal(BacaJo.angka('10.588PCS'), 10588);
    assert.equal(BacaJo.angka('1.250.000'), 1250000);
    assert.equal(BacaJo.angka('abc'), null);
  });

  it('PDF yang bukan JO memberi galat jelas', () => {
    const halaman = [{ lebar: 595, tinggi: 842, item: [{ teks: 'Faktur', x: 10, y: 10, ukuran: 9, blok: 1 }] }];
    assert.throws(() => BacaJo.bacaJo(halaman, PROSES), /bukan Job Order/);
  });
});

describe('bacaJo dengan beberapa ukuran dalam satu JO', () => {
  let blok = 0;
  const t = (x, y, teks, ukuran = 9) => ({ x, y, teks, ukuran, blok: (blok += 1) });
  const barisItem = (y, kode, ukuran, qty, spec = ['SCREEN PRINT >>', 'CENTRE FOLD >> QC >>', 'PACK']) => [
    t(34, y, kode), t(91, y - 11, 'LABEL CONTOH PUTIH'), t(91, y, 'UKURAN EROPA'), t(91, y + 10, ukuran),
    t(290, y - 5, 'Factory'), t(367, y, qty), t(470, y, `${qty}PCS`),
    ...spec.map((s, i) => t(91, y + 22 + i * 11, s)), t(91, y + 61, '15 X 84'),
    t(65, y + 94, 'Kode Barang'), t(239, y + 94, 'Nama Barang'), t(407, y + 88, 'Jumlah Yang'), t(514, y + 94, 'Satuan'),
    t(71, y + 125, 'SF000001'), t(167, y + 125, 'PITA PUTIH [WOVEN >> QC]'), t(419, y + 125, '10,5'), t(517, y + 125, 'Meter'),
    t(183, y + 160, 'Grand Total'), t(416, y + 160, '10,5'),
  ];
  const total = (y, jumlah, qtyPo) => [t(136, y, `Grand Total (${jumlah} item(s))`), t(335, y - 11, 'Qty Produksi'), t(407, y - 11, 'Qty PO'), t(349, y + 15, qtyPo), t(408, y + 15, qtyPo)];
  const kepala = [
    t(99, 36, 'JOB ORDER', 18), t(64, 49, 'PT CONTOH'), t(194, 49, ' / '), t(204, 49, 'ABC-540-'), t(101, 60, 'PO202601010001'),
    t(368, 38, 'ABC01/0001', 27), t(231, 75, 'TTD & TGL '), t(329, 75, '06/01/2026 '),
    t(459, 75, 'Tanggal selesai produksi'), t(478, 102, '16/01/2026', 12), t(465, 113, 'JO260106000000001'), t(37, 77, 'KET. TAMBAHAN:'),
    t(39, 153, 'Item Code'), t(91, 148, 'Nama Barang (FG) / Dimensi'), t(297, 148, 'Lokasi'), t(347, 153, 'Qty. SO'), t(394, 153, 'Qty Produksi'), t(464, 148, 'Qty. BOM'), t(523, 153, 'Kode File'),
  ];
  const hal = (item) => ({ lebar: 595, tinggi: 842, item });
  const baca = (...halaman) => BacaJo.bacaJo(halaman, PROSES);
  const contoh = () => baca(hal([...kepala, ...barisItem(183, 'FG001', 'S', '4.860'), ...barisItem(399, 'FG002', 'M', '5.196')]), hal([...barisItem(43, 'FG003', 'XL', '2.319'), ...total(250, 3, '12.375')]));

  it('mengambil semua ukuran, termasuk yang ada di halaman 2, dan menjumlahkan qty', () => {
    const { data, peringatan } = contoh();
    assert.deepEqual(data.rincian.map((r) => [r.kode, r.qty, r.ukuran]), [['FG001', 4860, '15 X 84'], ['FG002', 5196, '15 X 84'], ['FG003', 2319, '15 X 84']]);
    assert.equal(data.qty, 12375);
    assert.equal(data.item, 'LABEL CONTOH PUTIH UKURAN EROPA (S, M, XL)');
    assert.equal(data.spec, 'SCREEN PRINT >> CENTRE FOLD >> QC >> PACK');
    assert.deepEqual(data.langkah.map((l) => l.proses), ['Plat', 'Screen', 'Centre Fold', 'QC']);
    assert.deepEqual(data.material, [{ kode: 'SF000001', nama: 'PITA PUTIH [WOVEN >> QC]', jumlah: 31.5, satuan: 'Meter' }]);
    assert.ok(!peringatan.some((p) => /tidak cocok/.test(p)));
  });

  it('nomor PO yang bersambung ke baris kedua terbaca utuh', () => {
    assert.equal(contoh().data.noPo, 'ABC-540-PO202601010001');
  });

  it('kolom Qty Produksi kosong: memakai Qty SO dan memberi tahu', () => {
    assert.ok(contoh().peringatan.some((p) => /Qty Produksi kosong/.test(p)));
  });

  it('tanpa tanggal kirim: tanggal selesai produksi dipakai dan diberi peringatan', () => {
    const { data, peringatan } = contoh();
    assert.equal(data.tglKirim, '2026-01-16');
    assert.ok(peringatan.some((p) => /selesai produksi/.test(p)));
  });

  it('jumlah item atau total yang tidak cocok dengan Grand Total diberi peringatan', () => {
    const { peringatan } = baca(hal([...kepala, ...barisItem(183, 'FG001', 'S', '4.860'), ...total(400, 4, '16.110')]));
    assert.ok(peringatan.some((p) => /1 item terbaca.*4 item/.test(p)));
    assert.ok(peringatan.some((p) => /4\.860.*16\.110/.test(p)));
  });

  it('spec yang berbeda antar item diberi peringatan', () => {
    const { peringatan } = baca(hal([...kepala, ...barisItem(183, 'FG001', 'S', '10'), ...barisItem(399, 'FG002', 'M', '20', ['WOVEN >> QC'])]));
    assert.ok(peringatan.some((p) => /rute.*berbeda/i.test(p)));
  });

  it('Surat Jalan ditolak dengan pesan yang jelas', () => {
    assert.throws(() => baca(hal([t(200, 40, 'SURAT JALAN/', 18), t(300, 40, 'ABC01/0001', 18)])), /Surat Jalan/);
  });
});
