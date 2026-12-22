/*
 * Master data dan data contoh. Semua angka (kapasitas, nama, qty) hanya contoh.
 * Tanggal dibuat relatif terhadap "sekarang" supaya prototipe tetap masuk akal kapan pun dibuka.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./domain.js'));
  else root.DataContoh = factory(root.Domain);
})(typeof self !== 'undefined' ? self : this, function (Domain) {
  'use strict';

  /** Naikkan bila bentuk data berubah: data lama di browser akan diganti data contoh. */
  const VERSI_DATA = 1;
  const JAM_MS = 3600000;

  const MESIN = [
    { id: 'woven-1', nama: 'Woven 1', proses: 'Woven', tahap: 'cetak', kapasitasPerJam: 3000 },
    { id: 'flexo-1', nama: 'Flexo 1', proses: 'Flexo', tahap: 'cetak', kapasitasPerJam: 10000 },
    { id: 'flexo-2', nama: 'Flexo 2', proses: 'Flexo', tahap: 'cetak', kapasitasPerJam: 10000 },
    { id: 'screen-1', nama: 'Screen 1', proses: 'Screen', tahap: 'cetak', kapasitasPerJam: 4000 },
    { id: 'dtf-1', nama: 'DTF 1', proses: 'DTF', tahap: 'cetak', kapasitasPerJam: 2000 },
    { id: 'hangtag-1', nama: 'Hang Tag 1', proses: 'Hang Tag', tahap: 'cetak', kapasitasPerJam: 5000 },
    { id: 'slitting-1', nama: 'Slitting 1', proses: 'Slitting', tahap: 'finishing', kapasitasPerJam: 20000 },
    { id: 'hotcut-1', nama: 'Hot Cut 1', proses: 'Hot Cut', tahap: 'finishing', kapasitasPerJam: 15000 },
    { id: 'laser-1', nama: 'Laser 1', proses: 'Laser', tahap: 'finishing', kapasitasPerJam: 8000 },
    { id: 'qc-1', nama: 'Meja QC 1', proses: 'QC', tahap: 'qc', kapasitasPerJam: 30000 },
  ];

  const PROSES = [...new Set(MESIN.map((m) => m.proses))];
  const OPERATOR = ['Andi', 'Budi', 'Citra', 'Dewi', 'Eko', 'Fajar'];
  const ALASAN_BERHENTI = [
    'Mesin rusak',
    'Material habis',
    'Ganti shift',
    'Istirahat',
    'Setting / ganti plat',
    'Listrik padam',
  ];

  /** Riwayat scan dibentuk dari status langkah supaya data contoh konsisten. */
  function riwayatDariLangkah(daftarJo) {
    const catatan = daftarJo.flatMap((jo) =>
      jo.langkah.flatMap((l, langkahIdx) => {
        const dasar = { noJo: jo.noJo, langkahIdx, operator: l.operator, stasiunId: l.mesinId, alasan: null };
        const kosong = { qtyBaik: null, qtyReject: null };
        return [
          l.mulaiAt && { ...dasar, ...kosong, at: l.mulaiAt, aksi: 'mulai' },
          l.berhentiSejak && { ...dasar, ...kosong, at: l.berhentiSejak, aksi: 'berhenti', alasan: l.alasanBerhenti },
          l.selesaiAt && { ...dasar, at: l.selesaiAt, aksi: 'selesai', qtyBaik: l.qtyBaik, qtyReject: l.qtyReject },
        ].filter(Boolean);
      }),
    );
    return [...catatan].sort((a, b) => a.at.localeCompare(b.at));
  }

  /** @param {Date} now */
  function buatDataContoh(now) {
    const hariIni = Domain.tanggalKey(now);
    const tgl = (n) => Domain.tambahHari(hariIni, n);
    const jamLalu = (n) => new Date(now.getTime() - n * JAM_MS).toISOString();
    const L = (proses, mesinId, ubah = {}) => ({ ...Domain.langkahBaru(proses, mesinId), ...ubah });
    const selesai = (qtyBaik, qtyReject, jamYangLalu, operator) => ({
      status: 'selesai',
      operator,
      mulaiAt: jamLalu(jamYangLalu + 6),
      selesaiAt: jamLalu(jamYangLalu),
      akumulasiMs: 6 * JAM_MS,
      qtyBaik,
      qtyReject,
    });
    const jalan = (jamYangLalu, operator) => ({
      status: 'jalan',
      operator,
      mulaiAt: jamLalu(jamYangLalu),
      jalanSejak: jamLalu(jamYangLalu),
    });
    const jo = (data) => ({
      pentingTL: null,
      kesiapan: { material: true, plat: true, sampel: true },
      terkirimAt: null,
      dibuatAt: jamLalu(72),
      ...data,
    });

    const daftarJo = [
      jo({
        noJo: 'JO-0098', noSo: 'SO-1201', customer: 'Customer F', item: 'Care label', qty: 80000,
        tglKirim: tgl(10), pentingSales: false,
        langkah: [
          L('Flexo', 'flexo-2', selesai(79200, 800, 30, 'Budi')),
          L('Hot Cut', 'hotcut-1', selesai(78900, 300, 20, 'Eko')),
          L('QC', 'qc-1', selesai(78800, 100, 3, 'Fajar')),
        ],
      }),
      jo({
        noJo: 'JO-0099', noSo: 'SO-1202', customer: 'Customer E', item: 'Size label', qty: 60000,
        tglKirim: tgl(-1), pentingSales: false,
        langkah: [
          L('Flexo', 'flexo-2', selesai(59500, 500, 40, 'Budi')),
          L('Slitting', 'slitting-1', selesai(59300, 200, 12, 'Dewi')),
          L('QC', 'qc-1', jalan(1, 'Fajar')),
        ],
      }),
      jo({
        noJo: 'JO-0101', noSo: 'SO-1203', customer: 'Customer B', item: 'Printed label', qty: 150000,
        tglKirim: tgl(2), pentingSales: true,
        langkah: [
          L('Flexo', 'flexo-2', selesai(148500, 1500, 4, 'Budi')),
          L('Hot Cut', 'hotcut-1', jalan(1, 'Eko')),
          L('QC', 'qc-1'),
        ],
      }),
      jo({
        noJo: 'JO-0102', noSo: 'SO-1204', customer: 'Customer A', item: 'Care label satin', qty: 250000,
        tglKirim: tgl(3), pentingSales: true,
        langkah: [L('Flexo', 'flexo-1', jalan(2, 'Andi')), L('Hot Cut', 'hotcut-1'), L('QC', 'qc-1')],
      }),
      jo({
        noJo: 'JO-0103', noSo: 'SO-1205', customer: 'Customer C', item: 'Size label', qty: 300000,
        tglKirim: tgl(22), pentingSales: true,
        langkah: [L('Flexo', 'flexo-1'), L('Slitting', 'slitting-1'), L('QC', 'qc-1')],
      }),
      jo({
        noJo: 'JO-0104', noSo: 'SO-1206', customer: 'Customer D', item: 'Woven label', qty: 40000,
        tglKirim: tgl(4), pentingSales: false,
        langkah: [
          L('Woven', 'woven-1', {
            status: 'berhenti',
            operator: 'Citra',
            mulaiAt: jamLalu(3.5),
            akumulasiMs: 3 * JAM_MS,
            berhentiSejak: jamLalu(0.5),
            alasanBerhenti: 'Mesin rusak',
          }),
          L('Hot Cut', 'hotcut-1'),
          L('QC', 'qc-1'),
        ],
      }),
      jo({
        noJo: 'JO-0105', noSo: 'SO-1207', customer: 'Customer B', item: 'Woven label logo', qty: 30000,
        tglKirim: tgl(18), pentingSales: false,
        langkah: [L('Woven', 'woven-1'), L('Hot Cut', 'hotcut-1'), L('QC', 'qc-1')],
      }),
      jo({
        noJo: 'JO-0106', noSo: 'SO-1208', customer: 'Customer E', item: 'Printed label', qty: 50000,
        tglKirim: tgl(2), pentingSales: false,
        langkah: [L('Flexo', 'flexo-1'), L('Hot Cut', 'hotcut-1'), L('QC', 'qc-1')],
      }),
      jo({
        noJo: 'JO-0107', noSo: 'SO-1209', customer: 'Customer C', item: 'Hang tag', qty: 20000,
        tglKirim: tgl(12), pentingSales: true,
        kesiapan: { material: false, plat: true, sampel: true },
        langkah: [L('Hang Tag', 'hangtag-1'), L('QC', 'qc-1')],
      }),
      jo({
        noJo: 'JO-0109', noSo: 'SO-1210', customer: 'Customer A', item: 'Care label nylon', qty: 100000,
        tglKirim: tgl(25), pentingSales: false,
        langkah: [L('Flexo', 'flexo-1'), L('Hot Cut', 'hotcut-1'), L('QC', 'qc-1')],
      }),
    ];

    return {
      versi: VERSI_DATA,
      mesin: MESIN,
      jo: daftarJo,
      antrean: {},
      riwayat: riwayatDariLangkah(daftarJo),
      logUrutan: [],
    };
  }

  return { VERSI_DATA, MESIN, PROSES, OPERATOR, ALASAN_BERHENTI, buatDataContoh };
});
