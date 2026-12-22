'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Peta = require('../js/peta-supabase.js');
const D = require('../js/domain.js');

const ID_OP = '00000000-0000-0000-0000-000000000003';
const ID_TL = '00000000-0000-0000-0000-000000000002';

function barisContoh() {
  return {
    proses: [
      { nama: 'Flexo', tahap: 'cetak', urut: 2 },
      { nama: 'QC', tahap: 'qc', urut: 9 },
    ],
    mesin: [
      { id: 'qc-1', nama: 'Meja QC 1', proses: 'QC', kapasitas_per_jam: 30000, aktif: true },
      { id: 'flexo-1', nama: 'Flexo 1', proses: 'Flexo', kapasitas_per_jam: 10000, aktif: true },
      { id: 'flexo-9', nama: 'Flexo lama', proses: 'Flexo', kapasitas_per_jam: 1, aktif: false },
    ],
    profil: [
      { id: ID_OP, nama: 'Andi', peran: 'operator', aktif: true },
      { id: ID_TL, nama: 'TL PPIC', peran: 'tl_ppic', aktif: true },
    ],
    jo: [
      {
        no_jo: 'JO-2', no_so: 'SO-2', customer: 'B', item: 'Label', qty: 500, tgl_kirim: '2026-12-30',
        penting_sales: false, penting_tl: null, siap_material: true, siap_plat: true, siap_sampel: true,
        no_po: null, kode_item: null, ukuran: null, spec: null, catatan: null, tgl_jo: null, nama_file_pdf: null,
        terkirim_at: null, dibuat_at: '2026-12-18T02:00:00+00:00',
        langkah: [
          { urut: 2, proses: 'QC', mesin_id: 'qc-1', status: 'menunggu', operator_id: null, mulai_at: null, jalan_sejak: null,
            akumulasi_ms: 0, berhenti_sejak: null, alasan_berhenti: null, selesai_at: null, qty_baik: null, qty_reject: null },
          { urut: 1, proses: 'Flexo', mesin_id: 'flexo-1', status: 'jalan', operator_id: ID_OP,
            mulai_at: '2026-12-18T03:00:00+00:00', jalan_sejak: '2026-12-18T03:00:00+00:00', akumulasi_ms: '1200',
            berhenti_sejak: null, alasan_berhenti: null, selesai_at: null, qty_baik: null, qty_reject: null },
        ],
        jo_material: [],
      },
      {
        no_jo: 'JO-1', no_so: 'SO-1', customer: 'A', item: 'Hangtag', qty: 1000, tgl_kirim: '2026-12-24',
        penting_sales: true, penting_tl: false, siap_material: false, siap_plat: true, siap_sampel: true,
        no_po: '001/ABC', kode_item: 'FG1', ukuran: '25 X 47', spec: 'FLEXO >> QC', catatan: 'URGENT', tgl_jo: '2026-12-17',
        nama_file_pdf: 'jo.pdf', terkirim_at: null, dibuat_at: '2026-12-18T01:00:00+00:00',
        langkah: [
          { urut: 1, proses: 'Flexo', mesin_id: 'flexo-1', status: 'menunggu', operator_id: null, mulai_at: null,
            jalan_sejak: null, akumulasi_ms: 0, berhenti_sejak: null, alasan_berhenti: null, selesai_at: null,
            qty_baik: null, qty_reject: null },
        ],
        jo_material: [
          { urut: 2, kode: 'CTR109', nama: 'Konter', jumlah: '2289.1256', satuan: 'REPEAT' },
          { urut: 1, kode: 'SF01', nama: 'Nylon', jumlah: 497.636, satuan: 'Meter' },
        ],
      },
    ],
    riwayat: [
      { id: 7, at: '2026-12-18T03:00:00+00:00', no_jo: 'JO-2', urut: 1, mesin_id: 'flexo-1', aksi: 'mulai',
        operator_id: ID_OP, alasan: null, qty_baik: null, qty_reject: null },
      { id: 3, at: '2026-12-17T09:00:00+00:00', no_jo: 'JO-0', urut: null, mesin_id: null, aksi: 'kirim',
        operator_id: 'tidak-dikenal', alasan: null, qty_baik: null, qty_reject: null },
    ],
    antrean: [
      { mesin_id: 'flexo-1', tanggal: '2026-12-18', urutan: ['JO-1'], p1: [], diubah_manual: true,
        ditetapkan_oleh: ID_TL, ditetapkan_at: '2026-12-18T01:30:00+00:00' },
    ],
    logUrutan: [
      { id: 1, at: '2026-12-18T01:20:00+00:00', mesin_id: 'flexo-1', oleh: ID_TL, alasan: 'Customer minta',
        sebelum: ['JO-1'], sesudah: ['JO-1'] },
    ],
  };
}

describe('keState', () => {
  const state = Peta.keState(barisContoh());

  it('memetakan mesin aktif saja, dengan tahap dari tabel proses, urut sesuai proses', () => {
    assert.deepEqual(state.mesin, [
      { id: 'flexo-1', nama: 'Flexo 1', proses: 'Flexo', tahap: 'cetak', kapasitasPerJam: 10000 },
      { id: 'qc-1', nama: 'Meja QC 1', proses: 'QC', tahap: 'qc', kapasitasPerJam: 30000 },
    ]);
  });

  it('memetakan JO ke bentuk prototipe, urut waktu dibuat', () => {
    assert.deepEqual(state.jo.map((j) => j.noJo), ['JO-1', 'JO-2']);
    const jo1 = state.jo[0];
    assert.equal(jo1.tglKirim, '2026-12-24');
    assert.equal(jo1.pentingTL, false);
    assert.deepEqual(jo1.kesiapan, { material: false, plat: true, sampel: true });
    assert.equal(jo1.dokumen.noPo, '001/ABC');
    assert.deepEqual(jo1.dokumen.material.map((m) => [m.kode, m.jumlah]), [['SF01', 497.636], ['CTR109', 2289.1256]]);
  });

  it('JO tanpa data PDF punya dokumen null', () => {
    assert.equal(state.jo[1].dokumen, null);
  });

  it('langkah diurutkan, angka diubah jadi number, operator jadi nama', () => {
    const jo2 = state.jo[1];
    assert.deepEqual(jo2.langkah.map((l) => l.proses), ['Flexo', 'QC']);
    assert.equal(jo2.langkah[0].akumulasiMs, 1200);
    assert.equal(jo2.langkah[0].operator, 'Andi');
    assert.equal(jo2.langkah[0].status, 'jalan');
  });

  it('riwayat urut lama ke baru, stasiun gudang untuk KIRIM, operator tak dikenal tetap tampil', () => {
    assert.deepEqual(state.riwayat.map((r) => r.aksi), ['kirim', 'mulai']);
    assert.equal(state.riwayat[0].stasiunId, D.STASIUN_GUDANG);
    assert.equal(state.riwayat[0].operator, '(tidak dikenal)');
    assert.equal(state.riwayat[1].langkahIdx, 0);
  });

  it('antrean tersimpan per mesin, dengan nama yang menetapkan', () => {
    assert.deepEqual(state.antrean['flexo-1'], {
      tanggal: '2026-12-18',
      urutan: ['JO-1'],
      p1: [],
      ditetapkan: { oleh: 'TL PPIC', at: '2026-12-18T01:30:00+00:00' },
    });
    assert.equal(state.logUrutan[0].oleh, 'TL PPIC');
  });

  it('hasilnya bisa langsung dipakai logika prototipe', () => {
    assert.equal(D.kolomPapan(state.jo[0], state), 'belum-siap');
    assert.equal(D.joDiMesin(state, 'flexo-1').noJo, 'JO-2');
  });
});

describe('joKeRpc', () => {
  const input = {
    noJo: ' jo-9 ',
    noSo: 'SO-9',
    customer: 'Cust',
    item: 'Label',
    qty: 1200,
    tglKirim: '2026-12-30',
    pentingSales: true,
    kesiapan: { material: true, plat: false, sampel: true },
    langkah: [{ proses: 'Flexo', mesinId: 'flexo-1' }, { proses: 'QC', mesinId: 'qc-1' }],
    dokumen: { namaFile: 'a.pdf', noPo: 'PO', kodeItem: 'K', ukuran: 'U', spec: 'S', catatan: 'C', tglJo: '2026-12-17',
      material: [{ kode: 'M1', nama: 'N', jumlah: 1.5, satuan: 'm' }] },
  };

  it('mengubah isian form menjadi data RPC buat_jo', () => {
    assert.deepEqual(Peta.joKeRpc(input), {
      no_jo: 'jo-9', no_so: 'SO-9', customer: 'Cust', item: 'Label', qty: 1200, tgl_kirim: '2026-12-30',
      penting_sales: true, siap_material: true, siap_plat: false, siap_sampel: true,
      langkah: [{ proses: 'Flexo', mesin_id: 'flexo-1' }, { proses: 'QC', mesin_id: 'qc-1' }],
      dokumen: { nama_file: 'a.pdf', no_po: 'PO', kode_item: 'K', ukuran: 'U', spec: 'S', catatan: 'C', tgl_jo: '2026-12-17',
        material: [{ kode: 'M1', nama: 'N', jumlah: 1.5, satuan: 'm' }] },
    });
  });

  it('tanpa dokumen PDF, kunci dokumen tidak dikirim', () => {
    assert.equal('dokumen' in Peta.joKeRpc({ ...input, dokumen: null }), false);
  });
});

describe('scanKeRpc', () => {
  it('mengubah perintah scan menjadi argumen RPC scan_aksi', () => {
    assert.deepEqual(Peta.scanKeRpc({ noJo: 'JO-1', stasiunId: 'flexo-1', aksi: 'selesai', qtyBaik: 10, qtyReject: 0 }), {
      p_no_jo: 'JO-1', p_stasiun: 'flexo-1', p_aksi: 'selesai', p_alasan: null, p_qty_baik: 10, p_qty_reject: 0,
    });
  });
});

describe('aksiKeRpc', () => {
  it('memetakan setiap aksi layar ke fungsi RPC dan argumennya', () => {
    assert.deepEqual(Peta.aksiKeRpc('aturKesiapan', { noJo: 'JO-1', kunci: 'plat', nilai: true }), [
      'atur_kesiapan', { p_no_jo: 'JO-1', p_kunci: 'plat', p_nilai: true },
    ]);
    assert.deepEqual(Peta.aksiKeRpc('aturPentingTL', { noJo: 'JO-1', nilai: null }), [
      'atur_penting_tl', { p_no_jo: 'JO-1', p_nilai: null },
    ]);
    assert.deepEqual(Peta.aksiKeRpc('ubahUrutan', { mesinId: 'flexo-1', urutan: ['A', 'B'], alasan: 'Customer minta', oleh: 'x' }), [
      'ubah_urutan', { p_mesin: 'flexo-1', p_urutan: ['A', 'B'], p_alasan: 'Customer minta' },
    ]);
    assert.deepEqual(Peta.aksiKeRpc('tetapkanJadwal', { mesinId: 'flexo-1' }), ['tetapkan_jadwal', { p_mesin: 'flexo-1' }]);
    assert.equal(Peta.aksiKeRpc('scan', { noJo: 'JO-1', stasiunId: 'gudang', aksi: 'kirim' })[0], 'scan_aksi');
    assert.equal(Peta.aksiKeRpc('buatJo', { noJo: 'JO-1', langkah: [] })[1].p.no_jo, 'JO-1');
  });

  it('aksi yang tidak dikenal ditolak', () => {
    assert.throws(() => Peta.aksiKeRpc('hapusSemua', {}), /tidak dikenal/);
  });
});

describe('tanggalDiZona', () => {
  it('memakai tanggal Jakarta, bukan tanggal browser/UTC', () => {
    // 18 Des 2026 20:00 UTC = 19 Des 2026 03:00 WIB
    assert.equal(Peta.tanggalDiZona(new Date('2026-12-18T20:00:00Z'), 'Asia/Jakarta'), '2026-12-19');
    assert.equal(Peta.tanggalDiZona(new Date('2026-12-18T16:59:00Z'), 'Asia/Jakarta'), '2026-12-18');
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
    assert.equal(Peta.pesanGalat({ message: 'Bukan giliran JO-1.' }), 'Bukan giliran JO-1.');
    assert.equal(Peta.pesanGalat({ message: 'Invalid login credentials' }), 'NIK atau PIN salah.');
    assert.equal(Peta.pesanGalat({ message: 'Failed to fetch' }), 'Tidak terhubung ke server. Periksa koneksi internet.');
    assert.equal(Peta.pesanGalat(null), 'Terjadi galat yang tidak dikenal.');
  });
});
