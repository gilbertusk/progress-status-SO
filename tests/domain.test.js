'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../js/domain.js');
const DataContoh = require('../js/data.js');

const MESIN = [
  { id: 'flexo-1', nama: 'Flexo 1', proses: 'Flexo', tahap: 'cetak', kapasitasPerJam: 10000 },
  { id: 'hotcut-1', nama: 'Hot Cut 1', proses: 'Hot Cut', tahap: 'finishing', kapasitasPerJam: 15000 },
  { id: 'qc-1', nama: 'Meja QC 1', proses: 'QC', tahap: 'qc', kapasitasPerJam: 30000 },
];
const HARI_INI = '2026-12-17';
const NOW = new Date(2026, 11, 17, 10, 0, 0);
const JAM_MS = 3600000;
const tgl = (n) => D.tambahHari(HARI_INI, n);
const jamLalu = (n) => new Date(NOW.getTime() - n * JAM_MS).toISOString();

function buatLangkah(proses, mesinId, ubah = {}) {
  return { ...D.langkahBaru(proses, mesinId), ...ubah };
}

function buatJo(noJo, ubah = {}) {
  return {
    noJo,
    noSo: 'SO-0001',
    customer: 'Customer A',
    item: 'Size label',
    qty: 10000,
    tglKirim: tgl(13),
    pentingSales: false,
    pentingTL: null,
    kesiapan: { material: true, plat: true, sampel: true },
    langkah: [
      buatLangkah('Flexo', 'flexo-1'),
      buatLangkah('Hot Cut', 'hotcut-1'),
      buatLangkah('QC', 'qc-1'),
    ],
    terkirimAt: null,
    dibuatAt: NOW.toISOString(),
    ...ubah,
  };
}

function buatState(daftarJo, ubah = {}) {
  return { versi: 1, mesin: MESIN, jo: daftarJo, antrean: {}, riwayat: [], logUrutan: [], ...ubah };
}

const jalan = (jamYangLalu = 0) => ({
  status: 'jalan',
  operator: 'Andi',
  mulaiAt: jamLalu(jamYangLalu),
  jalanSejak: jamLalu(jamYangLalu),
});
const selesai = (qtyBaik = 9900) => ({
  status: 'selesai',
  qtyBaik,
  qtyReject: 100,
  selesaiAt: jamLalu(1),
});

function joDenganLangkah(noJo, statusLangkah, ubah = {}) {
  const dasar = buatJo(noJo, ubah);
  return {
    ...dasar,
    langkah: dasar.langkah.map((l, i) => ({ ...l, ...(statusLangkah[i] || {}) })),
  };
}

describe('tanggal', () => {
  it('menghitung selisih hari melewati pergantian tahun', () => {
    assert.equal(D.selisihHari('2026-12-30', '2027-01-02'), 3);
  });

  it('memakai tanggal lokal, bukan UTC', () => {
    assert.equal(D.tanggalKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  });

  it('menolak tanggal yang tidak ada di kalender', () => {
    assert.equal(D.isTanggalKeyValid('2026-02-30'), false);
    assert.equal(D.isTanggalKeyValid('2026-02-28'), true);
  });
});

describe('hitungPrioritas', () => {
  it('P1 bila penting dan mendesak', () => {
    assert.equal(D.hitungPrioritas(buatJo('A', { pentingSales: true, tglKirim: tgl(3) }), HARI_INI), 'P1');
  });

  it('P2 bila penting tapi belum mendesak', () => {
    assert.equal(D.hitungPrioritas(buatJo('A', { pentingSales: true, tglKirim: tgl(22) }), HARI_INI), 'P2');
  });

  it('P3 bila tidak penting tapi mendesak', () => {
    assert.equal(D.hitungPrioritas(buatJo('A', { tglKirim: tgl(2) }), HARI_INI), 'P3');
  });

  it('P4 bila tidak penting dan tidak mendesak', () => {
    assert.equal(D.hitungPrioritas(buatJo('A', { tglKirim: tgl(25) }), HARI_INI), 'P4');
  });

  it('batas mendesak tepat di ambang hari', () => {
    const ambang = D.AMBANG_MENDESAK_HARI;
    assert.equal(D.isMendesak(buatJo('A', { tglKirim: tgl(ambang) }), HARI_INI), true);
    assert.equal(D.isMendesak(buatJo('A', { tglKirim: tgl(ambang + 1) }), HARI_INI), false);
  });

  it('keputusan TL PPIC mengalahkan pengajuan Sales', () => {
    const jo = buatJo('A', { pentingSales: true, pentingTL: false, tglKirim: tgl(3) });
    assert.equal(D.hitungPrioritas(jo, HARI_INI), 'P3');
  });

  it('JO yang sudah lewat tanggal kirim tetap dianggap mendesak', () => {
    const jo = buatJo('A', { tglKirim: tgl(-1) });
    assert.equal(D.hitungPrioritas(jo, HARI_INI), 'P3');
    assert.equal(D.isTelat(jo, HARI_INI), true);
  });

  it('prioritas naik sendiri ketika tanggal kirim makin dekat', () => {
    const jo = buatJo('A', { pentingSales: true, tglKirim: tgl(22) });
    assert.equal(D.hitungPrioritas(jo, HARI_INI), 'P2');
    assert.equal(D.hitungPrioritas(jo, tgl(16)), 'P1');
  });
});

describe('kolomPapan', () => {
  const state = buatState([]);

  it('JO yang kesiapannya kurang masuk Belum siap', () => {
    const jo = buatJo('A', { kesiapan: { material: false, plat: true, sampel: true } });
    assert.equal(D.kolomPapan(jo, state), 'belum-siap');
    assert.deepEqual(D.kurangKesiapan(jo), ['Material']);
  });

  it('JO siap yang belum mulai proses pertama masuk Antre', () => {
    assert.equal(D.kolomPapan(buatJo('A'), state), 'antre');
  });

  it('JO yang sedang dicetak masuk Cetak / Tenun', () => {
    assert.equal(D.kolomPapan(joDenganLangkah('A', [jalan()]), state), 'cetak');
  });

  it('JO yang menunggu proses berikutnya masuk kolom proses berikutnya', () => {
    assert.equal(D.kolomPapan(joDenganLangkah('A', [selesai()]), state), 'finishing');
  });

  it('JO yang semua prosesnya selesai masuk Siap kirim', () => {
    const jo = joDenganLangkah('A', [selesai(), selesai(), selesai()]);
    assert.equal(D.kolomPapan(jo, state), 'siap-kirim');
  });

  it('JO yang sudah dikirim hilang dari papan', () => {
    const jo = joDenganLangkah('A', [selesai(), selesai(), selesai()], { terkirimAt: NOW.toISOString() });
    assert.equal(D.kolomPapan(jo, state), null);
  });
});

describe('susunAntrean', () => {
  const p4 = buatJo('A', { tglKirim: tgl(25) });
  const p2 = buatJo('B', { pentingSales: true, tglKirim: tgl(22) });
  const p3 = buatJo('C', { tglKirim: tgl(2) });
  const p1 = buatJo('D', { pentingSales: true, tglKirim: tgl(3) });
  const noJo = (daftar) => daftar.map((jo) => jo.noJo);

  it('otomatis urut prioritas lalu tanggal kirim', () => {
    const state = buatState([p4, p2, p3, p1]);
    assert.deepEqual(noJo(D.susunAntrean(state, 'flexo-1', HARI_INI)), ['D', 'B', 'C', 'A']);
  });

  it('tidak memuat JO yang di mesin, belum siap, atau sedang di proses lain', () => {
    const diMesin = joDenganLangkah('E', [jalan()]);
    const belumSiap = buatJo('F', { kesiapan: { material: false, plat: true, sampel: true } });
    const diFinishing = joDenganLangkah('G', [selesai()]);
    const state = buatState([p4, diMesin, belumSiap, diFinishing]);
    assert.deepEqual(noJo(D.susunAntrean(state, 'flexo-1', HARI_INI)), ['A']);
    assert.deepEqual(noJo(D.susunAntrean(state, 'hotcut-1', HARI_INI)), ['G']);
  });

  it('memakai urutan yang disimpan hari ini', () => {
    const state = buatState([p4, p2, p3], {
      antrean: { 'flexo-1': { tanggal: HARI_INI, urutan: ['A', 'C', 'B'], ditetapkan: null } },
    });
    assert.deepEqual(noJo(D.susunAntrean(state, 'flexo-1', HARI_INI)), ['A', 'C', 'B']);
  });

  it('mengabaikan urutan kemarin dan menyusun ulang otomatis', () => {
    const state = buatState([p4, p2, p3], {
      antrean: { 'flexo-1': { tanggal: tgl(-1), urutan: ['A', 'C', 'B'], ditetapkan: null } },
    });
    assert.deepEqual(noJo(D.susunAntrean(state, 'flexo-1', HARI_INI)), ['B', 'C', 'A']);
  });

  it('P1 baru menyela setelah P1 yang ada, prioritas lain masuk paling belakang', () => {
    const p1Lama = buatJo('H', { pentingSales: true, tglKirim: tgl(1) });
    const state = buatState([p4, p2, p1Lama, p1, p3], {
      antrean: { 'flexo-1': { tanggal: HARI_INI, urutan: ['H', 'B', 'A'], p1: ['H'], ditetapkan: null } },
    });
    assert.deepEqual(noJo(D.susunAntrean(state, 'flexo-1', HARI_INI)), ['H', 'D', 'B', 'A', 'C']);
  });

  it('JO yang naik jadi P1 setelah jadwal ditetapkan ikut menyela', () => {
    const ditetapkan = D.tetapkanJadwal(buatState([p2, p3, p4]), { mesinId: 'flexo-1', oleh: 'TL PPIC' }, NOW);
    assert.deepEqual(noJo(D.susunAntrean(ditetapkan, 'flexo-1', HARI_INI)), ['B', 'C', 'A']);

    const jadiP1 = D.aturPentingTL(ditetapkan, 'C', true);
    assert.deepEqual(noJo(D.susunAntrean(jadiP1, 'flexo-1', HARI_INI)), ['C', 'B', 'A']);
  });

  it('P1 yang sengaja ditaruh di belakang oleh TL PPIC tetap di tempatnya', () => {
    const diubah = D.ubahUrutan(
      buatState([p1, p2]),
      { mesinId: 'flexo-1', urutan: ['B', 'D'], alasan: 'Plat JO D belum siap', oleh: 'TL PPIC' },
      NOW,
    );
    assert.deepEqual(noJo(D.susunAntrean(diubah, 'flexo-1', HARI_INI)), ['B', 'D']);
  });
});

describe('estimasiAntrean', () => {
  it('menandai JO yang diperkirakan selesai setelah tanggal kirim', () => {
    const sedangJalan = joDenganLangkah('X', [jalan(2)], { qty: 250000, pentingSales: true, tglKirim: tgl(3) });
    const panjang = buatJo('B', { qty: 300000, pentingSales: true, tglKirim: tgl(22) });
    const mepet = buatJo('C', { qty: 50000, tglKirim: tgl(2) });
    const state = buatState([sedangJalan, panjang, mepet]);

    const hasil = D.estimasiAntrean(state, 'flexo-1', NOW);

    assert.deepEqual(hasil.map((e) => e.jo.noJo), ['X', 'B', 'C']);
    assert.deepEqual(hasil.map((e) => e.berisiko), [false, false, true]);
    assert.equal(Math.round(hasil[0].sisaJam), 23);
  });
});

describe('cekScan', () => {
  const p1 = buatJo('D', { pentingSales: true, tglKirim: tgl(3) });
  const p4 = buatJo('A', { tglKirim: tgl(25) });

  it('JO tidak ditemukan', () => {
    const hasil = D.cekScan(buatState([]), 'flexo-1', 'jo-9999', HARI_INI);
    assert.equal(hasil.ok, false);
    assert.match(hasil.pesan, /tidak ditemukan/);
  });

  it('JO belum siap tidak boleh naik mesin', () => {
    const jo = buatJo('A', { kesiapan: { material: false, plat: true, sampel: true } });
    const hasil = D.cekScan(buatState([jo]), 'flexo-1', 'A', HARI_INI);
    assert.equal(hasil.ok, false);
    assert.match(hasil.pesan, /Material/);
  });

  it('proses sebelumnya belum selesai: barang belum boleh pindah', () => {
    const hasil = D.cekScan(buatState([p4]), 'hotcut-1', 'A', HARI_INI);
    assert.equal(hasil.ok, false);
    assert.match(hasil.pesan, /belum boleh pindah/);
  });

  it('menolak JO yang bukan giliran berikutnya', () => {
    const hasil = D.cekScan(buatState([p4, p1]), 'flexo-1', 'A', HARI_INI);
    assert.equal(hasil.ok, false);
    assert.match(hasil.pesan, /Giliran berikutnya: D/);
  });

  it('menolak MULAI bila mesin masih memproses JO lain', () => {
    const diMesin = joDenganLangkah('E', [jalan()]);
    const hasil = D.cekScan(buatState([diMesin, p4]), 'flexo-1', 'A', HARI_INI);
    assert.equal(hasil.ok, false);
    assert.match(hasil.pesan, /masih memproses E/);
  });

  it('giliran pertama boleh MULAI', () => {
    const hasil = D.cekScan(buatState([p4, p1]), 'flexo-1', 'd', HARI_INI);
    assert.equal(hasil.ok, true);
    assert.deepEqual(hasil.aksi, ['mulai']);
  });

  it('tombol mengikuti status langkah', () => {
    const sedangJalan = joDenganLangkah('E', [jalan()]);
    const berhenti = joDenganLangkah('F', [{ status: 'berhenti', alasanBerhenti: 'Mesin rusak' }]);
    assert.deepEqual(D.cekScan(buatState([sedangJalan]), 'flexo-1', 'E', HARI_INI).aksi, ['berhenti', 'selesai']);
    assert.deepEqual(D.cekScan(buatState([berhenti]), 'flexo-1', 'F', HARI_INI).aksi, ['lanjut', 'selesai']);
  });

  it('gudang hanya menerima JO yang semua prosesnya selesai', () => {
    const lengkap = joDenganLangkah('G', [selesai(), selesai(), selesai()]);
    const belum = joDenganLangkah('H', [selesai(), selesai()]);
    const state = buatState([lengkap, belum]);
    assert.deepEqual(D.cekScan(state, D.STASIUN_GUDANG, 'G', HARI_INI).aksi, ['kirim']);
    assert.equal(D.cekScan(state, D.STASIUN_GUDANG, 'H', HARI_INI).ok, false);
  });
});

describe('terapkanAksi', () => {
  const perintah = (ubah) => ({ stasiunId: 'flexo-1', noJo: 'A', operator: 'Andi', ...ubah });

  it('MULAI menjalankan langkah, mencatat riwayat, dan tidak mengubah state lama', () => {
    const awal = buatState([buatJo('A')]);
    const salinan = JSON.parse(JSON.stringify(awal));

    const akhir = D.terapkanAksi(awal, perintah({ aksi: 'mulai' }), NOW);

    assert.equal(akhir.jo[0].langkah[0].status, 'jalan');
    assert.equal(akhir.jo[0].langkah[0].operator, 'Andi');
    assert.equal(akhir.riwayat.length, 1);
    assert.deepEqual(awal, salinan);
  });

  it('operator wajib dipilih', () => {
    const state = buatState([buatJo('A')]);
    assert.throws(() => D.terapkanAksi(state, perintah({ aksi: 'mulai', operator: '' }), NOW), /operator/);
  });

  it('BERHENTI wajib ada alasan', () => {
    const state = buatState([joDenganLangkah('A', [jalan(1)])]);
    assert.throws(() => D.terapkanAksi(state, perintah({ aksi: 'berhenti', alasan: ' ' }), NOW), /alasan/);
  });

  it('BERHENTI lalu LANJUT menyimpan lama jalan', () => {
    const state = buatState([joDenganLangkah('A', [jalan(1)])]);
    const berhenti = D.terapkanAksi(state, perintah({ aksi: 'berhenti', alasan: 'Mesin rusak' }), NOW);
    const langkah = berhenti.jo[0].langkah[0];
    assert.equal(langkah.status, 'berhenti');
    assert.equal(langkah.akumulasiMs, JAM_MS);
    assert.equal(langkah.alasanBerhenti, 'Mesin rusak');

    const lanjut = D.terapkanAksi(berhenti, perintah({ aksi: 'lanjut' }), NOW);
    assert.equal(lanjut.jo[0].langkah[0].status, 'jalan');
    assert.equal(lanjut.jo[0].langkah[0].alasanBerhenti, null);
  });

  it('SELESAI menolak hasil baik nol atau reject negatif', () => {
    const state = buatState([joDenganLangkah('A', [jalan(1)])]);
    assert.throws(() => D.terapkanAksi(state, perintah({ aksi: 'selesai', qtyBaik: 0, qtyReject: 0 }), NOW), /Hasil baik/);
    assert.throws(() => D.terapkanAksi(state, perintah({ aksi: 'selesai', qtyBaik: 10, qtyReject: -1 }), NOW), /Reject/);
  });

  it('SELESAI memindahkan JO ke proses berikutnya dengan qty hasil baik', () => {
    const state = buatState([joDenganLangkah('A', [jalan(1)])]);
    const akhir = D.terapkanAksi(state, perintah({ aksi: 'selesai', qtyBaik: 9800, qtyReject: 200 }), NOW);
    const jo = akhir.jo[0];
    assert.equal(D.kolomPapan(jo, akhir), 'finishing');
    assert.equal(D.qtyMasuk(jo, 1), 9800);
  });

  it('aksi yang tidak berlaku ditolak', () => {
    const state = buatState([buatJo('A')]);
    assert.throws(() => D.terapkanAksi(state, perintah({ aksi: 'selesai', qtyBaik: 1, qtyReject: 0 }), NOW), /tidak berlaku/);
  });

  it('KIRIM di gudang menandai JO terkirim', () => {
    const state = buatState([joDenganLangkah('A', [selesai(), selesai(), selesai()])]);
    const akhir = D.terapkanAksi(state, perintah({ stasiunId: D.STASIUN_GUDANG, aksi: 'kirim' }), NOW);
    assert.equal(akhir.jo[0].terkirimAt, NOW.toISOString());
  });
});

describe('tambahJo', () => {
  const inputValid = () => ({
    noJo: 'jo-0110',
    noSo: 'SO-1300',
    customer: 'Customer A',
    item: 'Size label',
    qty: 120000,
    tglKirim: tgl(5),
    pentingSales: true,
    kesiapan: { material: true, plat: true, sampel: false },
    langkah: [
      { proses: 'Flexo', mesinId: 'flexo-1' },
      { proses: 'Hot Cut', mesinId: 'hotcut-1' },
      { proses: 'QC', mesinId: 'qc-1' },
    ],
  });

  it('menambah JO baru dengan semua langkah menunggu', () => {
    const akhir = D.tambahJo(buatState([]), inputValid(), NOW);
    const jo = akhir.jo[0];
    assert.equal(jo.noJo, 'JO-0110');
    assert.deepEqual(jo.langkah.map((l) => l.status), ['menunggu', 'menunggu', 'menunggu']);
    assert.equal(D.kolomPapan(jo, akhir), 'belum-siap');
  });

  it('JO manual tidak punya dokumen sumber', () => {
    const akhir = D.tambahJo(buatState([]), inputValid(), NOW);
    assert.equal(akhir.jo[0].dokumen, null);
  });

  it('menyimpan ringkasan dokumen PDF tanpa ikut mengubah input asal', () => {
    const material = [{ kode: 'SF01', nama: 'Nylon', jumlah: 4.5, satuan: 'Meter', lain: 'dibuang' }];
    const input = {
      ...inputValid(),
      dokumen: { namaFile: 'jo.pdf', noPo: ' PO-1 ', kodeItem: 'FG1', ukuran: '25 X 47', spec: 'FLEXO >> QC', catatan: 'URGENT', tglJo: tgl(-1), material, sisipan: 'x' },
    };
    const jo = D.tambahJo(buatState([]), input, NOW).jo[0];
    assert.deepEqual(jo.dokumen, {
      namaFile: 'jo.pdf', noPo: 'PO-1', kodeItem: 'FG1', ukuran: '25 X 47', spec: 'FLEXO >> QC', catatan: 'URGENT', tglJo: tgl(-1),
      material: [{ kode: 'SF01', nama: 'Nylon', jumlah: 4.5, satuan: 'Meter' }],
    });
    assert.notEqual(jo.dokumen.material, material);
  });

  it('membatasi panjang teks dan jumlah material dari dokumen', () => {
    const material = Array.from({ length: 300 }, (_, i) => ({ kode: `M${i}`, nama: 'x'.repeat(900), jumlah: 1, satuan: 'm' }));
    const input = { ...inputValid(), dokumen: { catatan: 'a'.repeat(5000), material } };
    const { dokumen } = D.tambahJo(buatState([]), input, NOW).jo[0];
    assert.equal(dokumen.catatan.length, D.BATAS_TEKS_DOKUMEN);
    assert.equal(dokumen.material.length, D.BATAS_MATERIAL_DOKUMEN);
    assert.equal(dokumen.material[0].nama.length, D.BATAS_TEKS_DOKUMEN);
  });

  it('menolak No. JO ganda, qty nol, dan tanggal lewat', () => {
    const state = buatState([buatJo('JO-0110')]);
    const { ok, errors } = D.validasiJoBaru({ ...inputValid(), qty: 0, tglKirim: tgl(-1) }, state, HARI_INI);
    assert.equal(ok, false);
    assert.ok(errors.noJo && errors.qty && errors.tglKirim);
  });

  it('menolak alur tanpa proses, mesin yang tidak cocok, atau tanpa QC di akhir', () => {
    const state = buatState([]);
    const cek = (langkah) => D.validasiJoBaru({ ...inputValid(), langkah }, state, HARI_INI).errors.langkah;
    assert.ok(cek([]));
    assert.ok(cek([{ proses: 'Flexo', mesinId: 'hotcut-1' }, { proses: 'QC', mesinId: 'qc-1' }]));
    assert.ok(cek([{ proses: 'Flexo', mesinId: 'flexo-1' }]));
  });

  it('melempar galat berisi daftar error bila tidak valid', () => {
    assert.throws(() => D.tambahJo(buatState([]), { ...inputValid(), customer: '' }, NOW), /Customer/);
  });

  it('nomor JO berikutnya melanjutkan nomor terbesar', () => {
    const state = buatState([buatJo('JO-0109'), buatJo('JO-0098')]);
    assert.equal(D.nomorJoBerikutnya(state), 'JO-0110');
  });
});

describe('kesiapan, penting, dan urutan', () => {
  it('melengkapi kesiapan memindahkan JO dari Belum siap ke Antre', () => {
    const jo = buatJo('A', { kesiapan: { material: false, plat: true, sampel: true } });
    const akhir = D.aturKesiapan(buatState([jo]), 'A', 'material', true);
    assert.equal(D.kolomPapan(akhir.jo[0], akhir), 'antre');
  });

  it('kesiapan tidak bisa diubah setelah JO mulai diproses', () => {
    const state = buatState([joDenganLangkah('A', [jalan()])]);
    assert.throws(() => D.aturKesiapan(state, 'A', 'material', false), /sudah mulai/);
  });

  it('TL PPIC menetapkan penting', () => {
    const akhir = D.aturPentingTL(buatState([buatJo('A', { tglKirim: tgl(2) })]), 'A', true);
    assert.equal(D.hitungPrioritas(akhir.jo[0], HARI_INI), 'P1');
  });

  it('ubah urutan wajib alasan', () => {
    const state = buatState([buatJo('A'), buatJo('B', { pentingSales: true })]);
    assert.throws(
      () => D.ubahUrutan(state, { mesinId: 'flexo-1', urutan: ['A', 'B'], alasan: '', oleh: 'TL PPIC' }, NOW),
      /Alasan/,
    );
  });

  it('ubah urutan menyimpan urutan dan alasannya', () => {
    const state = buatState([buatJo('A'), buatJo('B', { pentingSales: true })]);
    const akhir = D.ubahUrutan(
      state,
      { mesinId: 'flexo-1', urutan: ['A', 'B'], alasan: 'Plat B belum dicuci', oleh: 'TL PPIC' },
      NOW,
    );
    assert.deepEqual(D.susunAntrean(akhir, 'flexo-1', HARI_INI).map((j) => j.noJo), ['A', 'B']);
    assert.equal(akhir.logUrutan[0].alasan, 'Plat B belum dicuci');
  });

  it('tetapkan jadwal mengunci urutan hari ini', () => {
    const state = buatState([buatJo('A'), buatJo('B', { pentingSales: true })]);
    const akhir = D.tetapkanJadwal(state, { mesinId: 'flexo-1', oleh: 'TL PPIC' }, NOW);
    const info = D.infoAntrean(akhir, 'flexo-1', HARI_INI);
    assert.equal(info.ditetapkan.oleh, 'TL PPIC');
    assert.deepEqual(akhir.antrean['flexo-1'].urutan, ['B', 'A']);
    assert.equal(D.infoAntrean(akhir, 'flexo-1', tgl(1)).ditetapkan, null);
  });
});

describe('data contoh', () => {
  it('cocok dengan angka di rancangan papan', () => {
    const now = new Date(2026, 11, 17, 10, 24);
    const state = DataContoh.buatDataContoh(now);
    const ringkas = D.ringkasanPapan(state, now);
    assert.equal(ringkas.aktif, 10);
    assert.equal(ringkas.p1, 2);
    assert.equal(ringkas.telat, 1);
    assert.equal(ringkas.berhenti, 1);
    assert.ok(ringkas.berisiko.has('JO-0106'));
  });

  it('antrean Flexo 1 sama dengan rancangan', () => {
    const now = new Date(2026, 11, 17, 10, 24);
    const state = DataContoh.buatDataContoh(now);
    const urutan = D.susunAntrean(state, 'flexo-1', D.tanggalKey(now)).map((j) => j.noJo);
    assert.deepEqual(urutan, ['JO-0103', 'JO-0106', 'JO-0109']);
  });
});

describe('ringkasAlur', () => {
  it('menandai langkah selesai, langkah sekarang, dan langkah berikutnya per JO', () => {
    const jo = buatJo('A', {
      langkah: [
        buatLangkah('Flexo', 'flexo-1', { status: 'selesai' }),
        buatLangkah('Hot Cut', 'hotcut-1', { status: 'jalan' }),
        buatLangkah('QC', 'qc-1'),
      ],
    });
    assert.deepEqual(D.ringkasAlur(jo), {
      langkah: [
        { proses: 'Flexo', status: 'selesai', posisi: 'lewat' },
        { proses: 'Hot Cut', status: 'jalan', posisi: 'sekarang' },
        { proses: 'QC', status: 'menunggu', posisi: 'nanti' },
      ],
      selesai: 1,
      total: 3,
      tuntas: false,
    });
  });

  it('alur tiap JO bisa beda panjang dan jenis prosesnya', () => {
    const jo = buatJo('B', { langkah: [buatLangkah('Hang Tag', 'hangtag-1'), buatLangkah('QC', 'qc-1')] });
    const r = D.ringkasAlur(jo);
    assert.deepEqual(r.langkah.map((l) => l.proses), ['Hang Tag', 'QC']);
    assert.equal(r.langkah[0].posisi, 'sekarang');
    assert.equal(r.total, 2);
  });

  it('JO yang semua langkahnya selesai dinyatakan tuntas', () => {
    const jo = buatJo('C', { langkah: [buatLangkah('Flexo', 'flexo-1', { status: 'selesai' }), buatLangkah('QC', 'qc-1', { status: 'selesai' })] });
    const r = D.ringkasAlur(jo);
    assert.equal(r.tuntas, true);
    assert.equal(r.selesai, 2);
    assert.ok(r.langkah.every((l) => l.posisi === 'lewat'));
  });
});
