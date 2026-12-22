'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Peta = require('../js/peta-supabase.js');
const D = require('../js/domain.js');

const ID_TL = '00000000-0000-0000-0000-000000000003';

function barisContoh() {
  const langkah = (urut, proses, ubah = {}) => ({
    urut, proses, status: 'menunggu', mesin_ids: [], diterima_oleh: null, diterima_at: null,
    diserahkan_oleh: null, selesai_at: null, qty_baik: null, qty_reject: null, ...ubah,
  });
  const jo = (ubah) => ({
    no_so: 'SO', customer: 'A', item: 'Label', qty: 500, tgl_kirim: '2026-12-30', penting_sales: false, penting_ppic: null,
    siap_material: true, siap_plat: true, siap_sampel: true, no_po: null, kode_item: null, ukuran: null, spec: null,
    catatan: null, tgl_jo: null, nama_file_pdf: null, terkirim_at: null, jo_material: [], ...ubah,
  });
  return {
    proses: [
      { nama: 'Gudang', tahap: 'gudang', urut: 10 },
      { nama: 'QC', tahap: 'qc', urut: 9 },
      { nama: 'Flexo', tahap: 'cetak', urut: 2 },
    ],
    mesin: [
      { id: 'qc-1', nama: 'Meja QC 1', proses: 'QC', kapasitas_per_jam: 30000, aktif: true },
      { id: 'flexo-1', nama: 'Flexo 1', proses: 'Flexo', kapasitas_per_jam: 10000, aktif: true },
      { id: 'flexo-9', nama: 'Flexo lama', proses: 'Flexo', kapasitas_per_jam: 1, aktif: false },
    ],
    profil: [{ id: ID_TL, nama: 'Andi', peran: 'tl_area', area: ['cetak'], aktif: true }],
    jo: [
      jo({
        no_jo: 'JO-2', kode_qr: 'B9MQ4T', dibuat_at: '2026-12-18T02:00:00+00:00',
        langkah: [
          langkah(3, 'Gudang'),
          langkah(2, 'QC', { status: 'dikerjakan', mesin_ids: ['qc-1'], diterima_oleh: 'tidak-dikenal', diterima_at: '2026-12-18T05:00:00+00:00' }),
          langkah(1, 'Flexo', {
            status: 'selesai', mesin_ids: ['flexo-1'], diterima_oleh: ID_TL, diterima_at: '2026-12-18T03:00:00+00:00',
            diserahkan_oleh: ID_TL, selesai_at: '2026-12-18T04:00:00+00:00', qty_baik: '490', qty_reject: 10,
          }),
        ],
      }),
      jo({
        no_jo: 'JO-1', kode_qr: 'A3KX7P', penting_ppic: false, siap_material: false, no_po: '001/ABC', dibuat_at: '2026-12-18T01:00:00+00:00',
        langkah: [langkah(1, 'Flexo'), langkah(2, 'QC'), langkah(3, 'Gudang')],
        jo_item: [
          { urut: 2, kode: 'F2', nama: 'Label M', ukuran: '15 X 84', qty: 20 },
          { urut: 1, kode: 'F1', nama: 'Label S', ukuran: '15 X 84', qty: 10 },
        ],
        jo_material: [
          { urut: 2, kode: 'M2', nama: 'Konter', jumlah: '2289.1256', satuan: 'REPEAT' },
          { urut: 1, kode: 'M1', nama: 'Nylon', jumlah: 497.636, satuan: 'Meter' },
        ],
      }),
    ],
    riwayat: [
      { id: 7, at: '2026-12-18T03:00:00+00:00', no_jo: null, kode: 'ZZZZZZ', proses: null, area: 'cetak', aksi: 'terima',
        oleh: ID_TL, ditolak: true, alasan: 'tidak ditemukan', mesin_ids: [], qty_baik: null, qty_reject: null },
      { id: 3, at: '2026-12-18T03:00:00+00:00', no_jo: 'JO-2', kode: 'B9MQ4T', proses: 'Flexo', area: 'cetak', aksi: 'terima',
        oleh: ID_TL, ditolak: false, alasan: null, mesin_ids: ['flexo-1'], qty_baik: null, qty_reject: null },
    ],
  };
}

describe('keState', () => {
  const state = Peta.keState(barisContoh());

  it('proses urut, mesin aktif saja dengan areanya', () => {
    assert.deepEqual(state.proses, [{ nama: 'Flexo', tahap: 'cetak' }, { nama: 'QC', tahap: 'qc' }, { nama: 'Gudang', tahap: 'gudang' }]);
    assert.deepEqual(state.mesin.map((m) => [m.id, m.tahap]), [['flexo-1', 'cetak'], ['qc-1', 'qc']]);
  });

  it('JO urut waktu dibuat, dengan kode QR, keputusan PPIC, dan material', () => {
    assert.deepEqual(state.jo.map((j) => [j.noJo, j.kodeQr, j.pentingPpic]), [['JO-1', 'A3KX7P', false], ['JO-2', 'B9MQ4T', null]]);
    assert.deepEqual(state.jo[0].dokumen.material.map((m) => [m.kode, m.jumlah]), [['M1', 497.636], ['M2', 2289.1256]]);
    assert.deepEqual(state.jo[0].dokumen.rincian.map((r) => [r.kode, r.qty]), [['F1', 10], ['F2', 20]]);
    assert.equal(state.jo[1].dokumen, null);
  });

  it('langkah punya bentuk yang sama persis dengan mode demo', () => {
    const [flexo, qc] = state.jo[1].langkah;
    assert.deepEqual(Object.keys(flexo).sort(), Object.keys(D.langkahBaru('Flexo', 'cetak')).sort());
    assert.deepEqual([flexo.tahap, flexo.qtyBaik, flexo.diserahkanOleh], ['cetak', 490, 'Andi']);
    assert.equal(qc.diterimaOleh, '(tidak dikenal)');
  });

  it('riwayat urut lama ke baru, termasuk scan yang ditolak', () => {
    assert.deepEqual(state.riwayat.map((r) => [r.noJo, r.ditolak, r.oleh]), [['JO-2', false, 'Andi'], [null, true, 'Andi']]);
  });

  it('hasilnya bisa langsung dipakai logika aplikasi', () => {
    assert.equal(D.kolomPapan(state.jo[0]), 'belum-siap');
    assert.equal(D.kolomPapan(state.jo[1]), 'qc');
    assert.deepEqual(D.cekScan(state, 'qc', 'B9MQ4T').aksi, ['mesin', 'serah']);
  });
});

describe('aksiKeRpc', () => {
  it('input JO menjadi argumen buat_jo; rute hanya nama proses', () => {
    const input = {
      noJo: ' jo-9 ', noSo: 'SO-9', customer: 'Cust', item: 'Label', qty: 1200, tglKirim: '2026-12-30', pentingSales: true,
      kesiapan: { material: true, sampel: true }, langkah: [{ proses: 'Flexo' }, { proses: 'QC' }], dokumen: null,
    };
    assert.deepEqual(Peta.aksiKeRpc('buatJo', input), ['buat_jo', { p: {
      no_jo: 'jo-9', no_so: 'SO-9', customer: 'Cust', item: 'Label', qty: 1200, tgl_kirim: '2026-12-30',
      penting_sales: true, siap_material: true, siap_plat: false, siap_sampel: true, rute: ['Flexo', 'QC'],
    } }]);
    const dokumen = { namaFile: 'a.pdf', noPo: 'PO', rincian: [{ kode: 'F1', nama: 'S', ukuran: '1 X 2', qty: 5 }], material: [{ kode: 'M1', nama: 'N', jumlah: 1.5, satuan: 'm' }] };
    assert.equal(Peta.joKeRpc({ ...input, dokumen }).dokumen.no_po, 'PO');
    assert.equal(Peta.joKeRpc({ ...input, dokumen }).dokumen.rincian[0].qty, 5);
  });

  it('scan tidak mengirim nama pelaku; qty yang bukan angka menjadi null', () => {
    assert.deepEqual(Peta.aksiKeRpc('scan', { kode: 'K7P2QX', area: 'cetak', aksi: 'serah', urut: 2, oleh: 'X', qtyBaik: NaN, qtyReject: 0 }), [
      'scan_jo', { p_kode: 'K7P2QX', p_area: 'cetak', p_aksi: 'serah', p_urut: 2, p_mesin_ids: null, p_qty_baik: null, p_qty_reject: 0 },
    ]);
  });

  it('kesiapan, prioritas, dan aksi yang tidak dikenal', () => {
    assert.deepEqual(Peta.aksiKeRpc('aturKesiapan', { noJo: 'JO-1', kunci: 'plat', nilai: true })[1], { p_no_jo: 'JO-1', p_kunci: 'plat', p_nilai: true });
    assert.deepEqual(Peta.aksiKeRpc('aturPenting', { noJo: 'JO-1', nilai: null }), ['atur_penting', { p_no_jo: 'JO-1', p_nilai: null }]);
    assert.throws(() => Peta.aksiKeRpc('hapusSemua', {}), /tidak dikenal/);
  });
});

describe('keHasil', () => {
  it('membaca jawaban scan_jo; RPC tanpa jawaban dianggap berhasil', () => {
    assert.deepEqual(Peta.keHasil({ ok: false, pesan: 'Ditolak', duplikat: false }), { ok: false, pesan: 'Ditolak', duplikat: false });
    assert.equal(Peta.keHasil({ ok: true, pesan: '', duplikat: true }).duplikat, true);
    assert.equal(Peta.keHasil('JO-1').ok, true);
    assert.equal(Peta.keHasil(null).ok, true);
  });
});

describe('emailDariNik', () => {
  it('membentuk email login dari NIK', () => {
    assert.equal(Peta.emailDariNik(' O01 ', 'pabrik.local'), 'o01@pabrik.local');
  });

  it('menolak NIK kosong atau berisi karakter aneh', () => {
    assert.throws(() => Peta.emailDariNik('  ', 'pabrik.local'), /NIK/);
    assert.throws(() => Peta.emailDariNik('a@b', 'pabrik.local'), /NIK/);
  });
});

describe('pesanGalat', () => {
  it('mengambil pesan galat RPC yang ramah', () => {
    assert.equal(Peta.pesanGalat({ message: 'JO-1 sudah ada.' }), 'JO-1 sudah ada.');
    assert.equal(Peta.pesanGalat({ message: 'Invalid login credentials' }), 'NIK atau PIN salah.');
    assert.equal(Peta.pesanGalat({ message: 'Failed to fetch' }), 'Tidak terhubung ke server. Periksa koneksi internet.');
    assert.equal(Peta.pesanGalat(null), 'Terjadi galat yang tidak dikenal.');
  });
});
