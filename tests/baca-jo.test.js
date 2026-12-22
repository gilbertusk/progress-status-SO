'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { ekstrakTeks } = require('../js/pdf-teks.js');
const BacaJo = require('../js/baca-jo.js');
const { MESIN } = require('../js/data.js');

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

  it('hanya membaca halaman pertama sesuai urutan /Kids, bukan nomor objek', async () => {
    const hasil = await ekstrakTeks(
      pdf(...katalog('5 0 R 3 0 R'), halaman(3, 4), stream(4, 'BT (dua) Tj ET'), halaman(5, 6), stream(6, 'BT (satu) Tj ET')),
    );
    assert.equal(hasil.length, 1);
    assert.equal(teksHalaman(hasil[0]), 'satu');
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
    const { langkah, peringatan } = BacaJo.alurDariSpec('WOVEN >> LASER', MESIN);
    assert.deepEqual(langkah.map((l) => l.proses), ['Woven', 'Laser', 'QC']);
    assert.ok(peringatan.some((p) => /QC/.test(p)));
  });

  it('proses yang tidak dikenal masuk peringatan', () => {
    const { langkah, peringatan } = BacaJo.alurDariSpec('FLEXO >> EMBOSS >> QC', MESIN);
    assert.deepEqual(langkah.map((l) => l.proses), ['Flexo', 'QC']);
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
    assert.throws(() => BacaJo.bacaJo(halaman, MESIN), /bukan Job Order/);
  });
});
