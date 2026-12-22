'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../js/domain.js');
const DataContoh = require('../js/data.js');

const { PROSES, MESIN } = DataContoh;
const HARI_INI = '2026-12-17';
const NOW = new Date(2026, 11, 17, 10, 0, 0);
const tgl = (n) => D.tambahHari(HARI_INI, n);
const detikLagi = (n) => new Date(NOW.getTime() + n * 1000);
const RUTE = ['Plat', 'Flexo', 'Slitting', 'Hot Cut', 'QC'];

const stateKosong = () => ({ versi: 1, proses: PROSES, mesin: MESIN, jo: [], riwayat: [] });

function inputJo(ubah = {}) {
  return {
    noJo: 'JO-1',
    noSo: 'SO-1',
    customer: 'Customer A',
    item: 'Size label',
    qty: 1000,
    tglKirim: tgl(13),
    pentingSales: false,
    kesiapan: { material: true, plat: false, sampel: true },
    langkah: RUTE.map((proses) => ({ proses })),
    ...ubah,
  };
}

const stateDengan = (ubah, kode = 'K7P2QX') => D.tambahJo(stateKosong(), inputJo(ubah), NOW, () => kode);

/** Jalankan beberapa scan berurutan (selisih 2 menit); gagal bila ada yang ditolak. */
function jalankan(state, daftar) {
  return daftar.reduce((s, p, i) => {
    const r = D.prosesScan(s, { kode: 'K7P2QX', oleh: 'TL', ...p }, detikLagi(120 * (i + 1)));
    assert.equal(r.hasil.ok, true, `${p.aksi} ${p.area}: ${r.hasil.pesan}`);
    return r.state;
  }, state);
}

const T = (area) => ({ area, aksi: 'terima' });
const S = (area, qtyBaik, qtyReject = 0) => ({ area, aksi: 'serah', qtyBaik, qtyReject });
const M = (area, ...mesinIds) => ({ area, aksi: 'mesin', mesinIds });
const SAMPAI_FLEXO_SERAH = [T('plat'), S('plat'), T('cetak'), M('cetak', 'flexo-1'), S('cetak', 980, 20)];

describe('tanggal & prioritas', () => {
  it('tanggal valid dan selisih hari', () => {
    assert.equal(D.isTanggalKeyValid('2026-02-30'), false);
    assert.equal(D.isTanggalKeyValid('2026-02-28'), true);
    assert.equal(D.selisihHari('2026-12-30', '2027-01-02'), 3);
  });

  it('P1..P4 dari penting dan mendesak', () => {
    const p = (pentingSales, hari, pentingPpic = null) =>
      D.hitungPrioritas({ pentingSales, pentingPpic, tglKirim: tgl(hari) }, HARI_INI);
    assert.equal(p(true, 7), 'P1');
    assert.equal(p(true, 8), 'P2');
    assert.equal(p(false, -1), 'P3');
    assert.equal(p(false, 8), 'P4');
    assert.equal(p(true, 3, false), 'P3', 'keputusan PPIC menang');
  });

  it('urutan otomatis: prioritas, tanggal kirim, No. JO', () => {
    const jo = (noJo, pentingSales, hari) => ({ noJo, pentingSales, pentingPpic: null, tglKirim: tgl(hari) });
    const urut = D.urutkanOtomatis([jo('C', false, 20), jo('B', true, 5), jo('A', true, 5), jo('D', true, 1)], HARI_INI);
    assert.deepEqual(urut.map((j) => j.noJo), ['D', 'A', 'B', 'C']);
  });
});

describe('tambahJo', () => {
  it('membuat rute per proses, menambah Gudang di akhir, dan kode QR', () => {
    const jo = stateDengan().jo[0];
    assert.deepEqual(jo.langkah.map((l) => [l.proses, l.tahap, l.status]), [
      ['Plat', 'plat', 'menunggu'], ['Flexo', 'cetak', 'menunggu'], ['Slitting', 'finishing', 'menunggu'],
      ['Hot Cut', 'finishing', 'menunggu'], ['QC', 'qc', 'menunggu'], ['Gudang', 'gudang', 'menunggu'],
    ]);
    assert.equal(jo.kodeQr, 'K7P2QX');
  });

  it('kode QR acak 6 karakter tanpa huruf/angka yang mirip, dan tidak dipakai dua kali', () => {
    for (let i = 0; i < 200; i += 1) assert.match(D.buatKodeQr(), /^[A-HJ-NP-Z2-9]{6}$/);
    const antre = ['K7P2QX', 'K7P2QX', 'BARU22'];
    const s = D.tambahJo(stateDengan(), inputJo({ noJo: 'JO-2' }), NOW, () => antre.shift());
    assert.equal(s.jo[1].kodeQr, 'BARU22');
  });

  it('menolak rute yang salah', () => {
    const galat = (langkah) => D.validasiJoBaru(inputJo({ langkah: langkah.map((proses) => ({ proses })) }), stateKosong(), HARI_INI).errors.langkah;
    assert.match(galat([]), /minimal/);
    assert.match(galat(['Flexo']), /QC/);
    assert.match(galat(['Flexo', 'Plat', 'QC']), /Plat/);
    assert.match(galat(['Flexo', 'Gudang', 'QC']), /Gudang/);
    assert.match(galat(['Emboss', 'QC']), /tidak dikenal/);
    assert.equal(galat(['Woven', 'QC']), undefined);
  });

  it('menolak isian kosong, No. JO ganda, qty dan tanggal yang salah', () => {
    const cek = (ubah, state = stateKosong()) => Object.keys(D.validasiJoBaru(inputJo(ubah), state, HARI_INI).errors);
    assert.deepEqual(cek({ noJo: ' jo-1 ' }, stateDengan()), ['noJo']);
    assert.deepEqual(cek({ noSo: '', customer: '', item: '' }), ['noSo', 'customer', 'item']);
    assert.deepEqual(cek({ qty: 1.5 }), ['qty']);
    assert.deepEqual(cek({ tglKirim: tgl(-1) }), ['tglKirim']);
    assert.throws(() => D.tambahJo(stateKosong(), inputJo({ qty: 0 }), NOW), /Qty/);
  });

  it('dokumen PDF dibersihkan dan dibatasi', () => {
    const material = Array.from({ length: 250 }, () => ({ kode: 'X'.repeat(900), nama: 'N', jumlah: 'abc', satuan: 'm', lain: 1 }));
    const d = stateDengan({ dokumen: { noPo: 'PO', tglJo: 'salah', material, lain: 1 } }).jo[0].dokumen;
    assert.equal(d.material.length, D.BATAS_MATERIAL_DOKUMEN);
    assert.equal(d.material[0].kode.length, D.BATAS_TEKS_DOKUMEN);
    assert.equal(d.material[0].jumlah, null);
    assert.equal(d.tglJo, null);
    assert.equal('lain' in d, false);
    assert.equal(stateDengan().jo[0].dokumen, null);
  });

  it('nomor JO berikutnya', () => {
    assert.equal(D.nomorJoBerikutnya(stateDengan({ noJo: 'JO-0109' })), 'JO-0110');
  });
});

describe('kesiapan', () => {
  it('area Plat tidak menunggu plat, tetapi tetap butuh material & sampel', () => {
    assert.deepEqual(D.kurangKesiapan(stateDengan().jo[0]), []);
    const kurang = stateDengan({ kesiapan: { material: false, plat: false, sampel: true } }).jo[0];
    assert.deepEqual(D.kurangKesiapan(kurang), ['Material']);
    assert.equal(D.kolomPapan(kurang), 'belum-siap');
  });

  it('rute tanpa Plat butuh plat yang sudah siap sebelum Cetak', () => {
    const s = stateDengan({ langkah: [{ proses: 'Flexo' }, { proses: 'QC' }] });
    const r = D.prosesScan(s, { kode: 'K7P2QX', oleh: 'TL', ...T('cetak') }, NOW);
    assert.equal(r.hasil.ok, false);
    assert.match(r.hasil.pesan, /Plat/);
  });

  it('SERAH di Plat otomatis menandai plat siap', () => {
    const jo = jalankan(stateDengan(), [T('plat'), S('plat')]).jo[0];
    assert.equal(jo.kesiapan.plat, true);
    assert.equal(jo.langkah[0].qtyBaik, null, 'plat tidak dihitung pcs');
    assert.equal(D.kolomPapan(jo), 'cetak');
  });

  it('kesiapan terkunci setelah JO diterima area pertama', () => {
    assert.equal(D.aturKesiapan(stateDengan(), 'JO-1', 'plat', true).jo[0].kesiapan.plat, true);
    const s = jalankan(stateDengan(), [T('plat')]);
    assert.throws(() => D.aturKesiapan(s, 'JO-1', 'material', false), /sudah mulai/);
    assert.throws(() => D.aturKesiapan(s, 'JO-1', 'tinta', true), /tidak dikenal/);
  });
});

describe('scan TERIMA & SERAH', () => {
  it('alur lengkap Plat sampai Gudang', () => {
    const s = jalankan(stateDengan(), [
      ...SAMPAI_FLEXO_SERAH,
      T('finishing'), S('finishing', 975, 5),
      T('finishing'), S('finishing', 970, 5),
      T('qc'), S('qc', 960, 10),
      T('gudang'), S('gudang', 960),
    ]);
    const jo = s.jo[0];
    assert.ok(jo.langkah.every((l) => l.status === 'selesai'));
    assert.ok(jo.terkirimAt);
    assert.equal(D.statusJo(jo), 'terkirim');
    assert.equal(D.kolomPapan(jo), null);
  });

  it('TERIMA mencatat siapa dan kapan; mesin tunggal terisi otomatis', () => {
    const jo = jalankan(stateDengan(), [...SAMPAI_FLEXO_SERAH, T('finishing')]).jo[0];
    const slitting = jo.langkah[2];
    assert.equal(slitting.status, 'dikerjakan');
    assert.equal(slitting.diterimaOleh, 'TL');
    assert.ok(slitting.diterimaAt);
    assert.deepEqual(slitting.mesinIds, ['slitting-1']);
  });

  it('proses dengan beberapa mesin: SERAH ditolak sebelum mesin dipilih, boleh lebih dari satu', () => {
    const s = jalankan(stateDengan(), [T('plat'), S('plat'), T('cetak')]);
    assert.deepEqual(s.jo[0].langkah[1].mesinIds, []);
    const tolak = D.prosesScan(s, { kode: 'K7P2QX', oleh: 'TL', ...S('cetak', 1000) }, detikLagi(900));
    assert.match(tolak.hasil.pesan, /mesin/i);
    const dua = D.prosesScan(s, { kode: 'K7P2QX', oleh: 'TL', ...M('cetak', 'flexo-1', 'flexo-2', 'flexo-1') }, detikLagi(900));
    assert.deepEqual(dua.state.jo[0].langkah[1].mesinIds, ['flexo-1', 'flexo-2']);
    const salah = D.prosesScan(s, { kode: 'K7P2QX', oleh: 'TL', ...M('cetak', 'laser-1') }, detikLagi(900));
    assert.equal(salah.hasil.ok, false);
  });

  it('area yang belum gilirannya ditolak: belum SERAH tidak boleh pindah', () => {
    const s = jalankan(stateDengan(), [T('plat')]);
    const r = D.prosesScan(s, { kode: 'K7P2QX', oleh: 'TL', ...T('cetak') }, detikLagi(900));
    assert.equal(r.hasil.ok, false);
    assert.match(r.hasil.pesan, /belum di-scan SERAH/);
    assert.equal(r.state.jo[0].langkah[1].status, 'menunggu');
  });

  it('SERAH sebelum TERIMA ditolak', () => {
    const r = D.prosesScan(stateDengan(), { kode: 'K7P2QX', oleh: 'TL', ...S('plat') }, NOW);
    assert.equal(r.hasil.ok, false);
    assert.match(r.hasil.pesan, /SERAH tidak berlaku/);
  });

  it('qty dibatasi hasil proses sebelumnya + toleransi 5%', () => {
    const s = jalankan(stateDengan(), [...SAMPAI_FLEXO_SERAH, T('finishing')]);
    assert.equal(D.qtyMasuk(s.jo[0], 2), 980);
    assert.equal(D.batasQty(980), 1029);
    const serah = (baik, reject) => D.prosesScan(s, { kode: 'K7P2QX', oleh: 'TL', ...S('finishing', baik, reject) }, detikLagi(9000)).hasil;
    assert.equal(serah(1000, 29).ok, true);
    assert.equal(serah(1000, 30).ok, false);
    assert.equal(serah(0, 10).ok, false);
    assert.equal(serah(10.5, 0).ok, false);
    assert.equal(serah(900, -1).ok, false);
    assert.equal(serah(NaN, 0).ok, false);
  });

  it('scan ganda dalam 60 detik dihitung sekali, setelahnya ditolak', () => {
    const p = { kode: 'K7P2QX', oleh: 'TL', ...T('plat') };
    const satu = D.prosesScan(stateDengan(), p, NOW);
    const dua = D.prosesScan(satu.state, p, detikLagi(59));
    assert.deepEqual([dua.hasil.ok, dua.hasil.duplikat], [true, true]);
    assert.equal(dua.state, satu.state);
    assert.equal(D.prosesScan(satu.state, p, detikLagi(61)).hasil.ok, false);
  });

  it('SERAH dari layar basi ditolak bila JO sudah pindah ke proses lain di area yang sama', () => {
    const s = jalankan(stateDengan(), [...SAMPAI_FLEXO_SERAH, T('finishing')]); // langkah 3 = Slitting
    const serahBasi = { kode: 'K7P2QX', oleh: 'TL', ...S('finishing', 980), urut: 3 };
    const t0 = detikLagi(9000).getTime();
    const a = D.prosesScan(s, serahBasi, new Date(t0));
    assert.equal(D.prosesScan(a.state, serahBasi, new Date(t0 + 2000)).hasil.duplikat, true, 'ketuk ganda tetap aman');
    const b = D.prosesScan(a.state, { kode: 'K7P2QX', oleh: 'TL', ...T('finishing'), urut: 4 }, new Date(t0 + 3000));
    const c = D.prosesScan(b.state, serahBasi, new Date(t0 + 5000));
    assert.equal(c.hasil.ok, false);
    assert.match(c.hasil.pesan, /sudah pindah langkah/);
    assert.equal(c.state.jo[0].langkah[3].status, 'dikerjakan', 'Hot Cut tidak ikut selesai');
  });

  it('dua proses di area yang sama tidak dianggap scan ganda', () => {
    const s = jalankan(stateDengan(), [...SAMPAI_FLEXO_SERAH, T('finishing')]);
    const t0 = detikLagi(9000).getTime();
    const scan = (st, p, dtk) => D.prosesScan(st, { kode: 'K7P2QX', oleh: 'TL', ...p }, new Date(t0 + dtk * 1000));
    const a = scan(s, S('finishing', 980), 0);
    const b = scan(a.state, T('finishing'), 5);
    const c = scan(b.state, S('finishing', 980), 10);
    assert.deepEqual([a, b, c].map((r) => [r.hasil.ok, r.hasil.duplikat]), [[true, false], [true, false], [true, false]]);
    assert.equal(c.state.jo[0].langkah[3].status, 'selesai');
  });

  it('SERAH Gudang ganda dalam 60 detik tidak menjadi galat; setelahnya JO terkirim ditolak', () => {
    const s = jalankan(stateDengan({ langkah: [{ proses: 'Woven' }, { proses: 'QC' }], kesiapan: { material: true, plat: true, sampel: true } }), [
      T('cetak'), S('cetak', 1000), T('qc'), S('qc', 1000), T('gudang'),
    ]);
    const p = { kode: 'K7P2QX', oleh: 'TL', ...S('gudang', 1000) };
    const kirim = D.prosesScan(s, p, detikLagi(900));
    assert.equal(D.prosesScan(kirim.state, p, detikLagi(910)).hasil.duplikat, true);
    assert.match(D.prosesScan(kirim.state, p, detikLagi(990)).hasil.pesan, /sudah dikirim/);
  });

  it('scan yang ditolak tetap tercatat beserta alasan, sekali per menit', () => {
    const p = { kode: 'K7P2QX', oleh: 'TL', ...T('qc') };
    const r = D.prosesScan(stateDengan(), p, NOW);
    const catatan = r.state.riwayat.at(-1);
    assert.equal(catatan.ditolak, true);
    assert.equal(catatan.alasan, r.hasil.pesan);
    assert.equal(catatan.area, 'qc');
    assert.equal(D.prosesScan(r.state, p, detikLagi(5)).state.riwayat.length, r.state.riwayat.length);
    const asing = D.prosesScan(stateDengan(), { ...p, kode: 'ZZZZZZ' }, NOW);
    assert.equal(asing.state.riwayat.at(-1).noJo, null);
    assert.match(asing.hasil.pesan, /tidak ditemukan/);
  });

  it('aksi cek mencatat penolakan tetapi tidak mengubah JO yang sah', () => {
    const s = stateDengan();
    const sah = D.prosesScan(s, { kode: 'K7P2QX', oleh: 'TL', area: 'plat', aksi: 'cek' }, NOW);
    assert.equal(sah.hasil.ok, true);
    assert.equal(sah.state, s);
    const tolak = D.prosesScan(s, { kode: 'K7P2QX', oleh: 'TL', area: 'gudang', aksi: 'cek' }, NOW);
    assert.equal(tolak.state.riwayat.length, s.riwayat.length + 1);
  });

  it('wajib ada nama, area yang dikenal, dan aksi yang dikenal', () => {
    const p = { kode: 'K7P2QX', oleh: 'TL', ...T('plat') };
    assert.throws(() => D.prosesScan(stateDengan(), { ...p, oleh: ' ' }, NOW), /nama/i);
    assert.throws(() => D.prosesScan(stateDengan(), { ...p, area: 'kantin' }, NOW), /Area/);
    assert.throws(() => D.prosesScan(stateDengan(), { ...p, aksi: 'hapus' }, NOW), /Aksi/);
  });

  it('tidak mengubah state masukan', () => {
    const s = stateDengan();
    const salinan = structuredClone(s);
    D.prosesScan(s, { kode: 'K7P2QX', oleh: 'TL', ...T('plat') }, NOW);
    assert.deepEqual(s, salinan);
  });
});

describe('kode dari scan', () => {
  it('menerima alamat QR, kode, atau No. JO', () => {
    const s = stateDengan();
    ['https://contoh.app/#/j/K7P2QX', 'https://contoh.app/j/k7p2qx', ' k7p2qx ', 'jo-1'].forEach((x) =>
      assert.equal(D.cariJoDariScan(s, x)?.noJo, 'JO-1', x),
    );
    assert.equal(D.cariJoDariScan(s, 'TIDAKADA'), null);
    assert.equal(D.cariJoDariScan(s, ''), null);
  });

  it('alamat QR memuat kode, tanpa data JO', () => {
    assert.equal(D.alamatQr('https://contoh.app/', 'K7P2QX'), 'https://contoh.app/#/j/K7P2QX');
    assert.equal(D.alamatQr('https://contoh.app/index.html?v=1#/input', 'K7P2QX'), 'https://contoh.app/index.html#/j/K7P2QX');
  });
});

describe('papan', () => {
  it('JO yang menunggu diterima tampil di area berikutnya, dengan waktu sejak diserahkan', () => {
    const jo = jalankan(stateDengan(), SAMPAI_FLEXO_SERAH).jo[0];
    assert.equal(D.kolomPapan(jo), 'finishing');
    assert.equal(D.statusJo(jo), 'menunggu');
    assert.equal(D.sejakKapan(jo), jo.langkah[1].selesaiAt);
    assert.equal(D.sejakKapan(stateDengan().jo[0]), NOW.toISOString());
  });

  it('ringkasAlur menandai posisi tiap langkah', () => {
    const r = D.ringkasAlur(jalankan(stateDengan(), [T('plat'), S('plat'), T('cetak')]).jo[0]);
    assert.deepEqual(r.langkah.slice(0, 3).map((l) => l.posisi), ['lewat', 'sekarang', 'nanti']);
    assert.deepEqual([r.selesai, r.total, r.tuntas], [1, 6, false]);
  });

  it('daftar area: menunggu diterima dan sedang dikerjakan', () => {
    const menunggu = D.daftarArea(stateDengan(), 'plat', HARI_INI);
    assert.deepEqual([menunggu.menunggu.length, menunggu.dikerjakan.length], [1, 0]);
    const kerja = D.daftarArea(jalankan(stateDengan(), [T('plat')]), 'plat', HARI_INI);
    assert.deepEqual([kerja.menunggu.length, kerja.dikerjakan.length], [0, 1]);
  });

  it('ringkasan data contoh konsisten', () => {
    const s = DataContoh.buatDataContoh(NOW);
    const r = D.ringkasanPapan(s, HARI_INI);
    assert.equal(r.aktif, s.jo.length);
    assert.equal(r.belumSiap + r.menunggu + r.dikerjakan, r.aktif);
    assert.equal(new Set(s.jo.map((j) => j.kodeQr)).size, s.jo.length);
    s.jo.forEach((jo) => {
      assert.equal(jo.langkah.at(-1).proses, 'Gudang');
      const aktif = D.indeksLangkahAktif(jo);
      jo.langkah.forEach((l, i) => assert.equal(l.status === 'selesai', i < aktif, jo.noJo));
    });
    assert.ok(s.riwayat.length > 0);
  });

  it('keputusan penting oleh PPIC', () => {
    assert.equal(D.aturPentingPpic(stateDengan(), 'JO-1', true).jo[0].pentingPpic, true);
    assert.equal(D.aturPentingPpic(stateDengan(), 'JO-1', null).jo[0].pentingPpic, null);
    assert.throws(() => D.aturPentingPpic(stateDengan(), 'X', true), /tidak ditemukan/);
  });
});

describe('areaUntukScan', () => {
  const s = jalankan(stateDengan(), SAMPAI_FLEXO_SERAH); // JO sekarang di Finishing
  it('mengikuti posisi JO bila akun memegang area itu', () => {
    assert.equal(D.areaUntukScan(s, 'K7P2QX', ['cetak', 'finishing'], 'cetak'), 'finishing');
  });
  it('tetap area semula bila JO ada di area lain atau kodenya tidak dikenal, supaya penolakannya jelas', () => {
    assert.equal(D.areaUntukScan(s, 'K7P2QX', ['cetak'], 'cetak'), 'cetak');
    assert.equal(D.areaUntukScan(s, 'ZZZZZZ', ['cetak', 'qc'], 'qc'), 'qc');
  });
});

describe('hak akses', () => {
  it('peran menentukan layar dan area', () => {
    const tl = { peran: 'tl_area', area: ['finishing', 'qc'] };
    assert.equal(D.bolehScan(tl, 'finishing'), true);
    assert.equal(D.bolehScan(tl, 'cetak'), false);
    assert.equal(D.bolehScan({ peran: 'master', area: [] }, 'cetak'), true);
    assert.equal(D.bolehScan({ peran: 'admin_ppic', area: [] }, 'cetak'), false);
    assert.equal(D.bolehScan(null, 'cetak'), true, 'mode demo tanpa login');
    assert.equal(D.boleh({ peran: 'admin_ppic' }, 'inputJo'), true);
    assert.equal(D.boleh({ peran: 'ppic' }, 'prioritas'), true);
    assert.equal(D.boleh({ peran: 'lihat' }, 'inputJo'), false);
  });
});
