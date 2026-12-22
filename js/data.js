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
  const VERSI_DATA = 2;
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

  /** Proses yang ada di spec PDF, tetapi mesinnya belum didaftarkan (TL tidak diminta memilih mesin). */
  const PROSES_TANPA_MESIN = [{ nama: 'Centre Fold', tahap: 'finishing' }, { nama: 'Ultra Sonic', tahap: 'finishing' }];

  const PROSES = [
    { nama: 'Plat', tahap: 'plat' },
    ...[...new Map(MESIN.map((m) => [m.proses, m.tahap]))].map(([nama, tahap]) => ({ nama, tahap })),
    ...PROSES_TANPA_MESIN,
    { nama: 'Gudang', tahap: 'gudang' },
  ];
  const TL = ['Andi (Plat)', 'Budi (Cetak)', 'Citra (Finishing)', 'Dewi (QC)', 'Eko (Gudang)'];
  const TL_AREA = { plat: TL[0], cetak: TL[1], finishing: TL[2], qc: TL[3], gudang: TL[4] };
  /** Pengganti login di mode demo; bentuknya sama dengan pengguna dari Supabase. */
  const AKUN_DEMO = [
    ...Object.entries(TL_AREA).map(([area, nama]) => ({ nama, peran: 'tl_area', area: [area] })),
    { nama: 'Fajar (pengganti Cetak + Finishing)', peran: 'tl_area', area: ['cetak', 'finishing'] },
  ];

  /** Riwayat scan dibentuk dari status langkah supaya data contoh konsisten. */
  function riwayatDariLangkah(daftarJo) {
    const catatan = daftarJo.flatMap((jo) =>
      jo.langkah.flatMap((l, i) => {
        const dasar = {
          noJo: jo.noJo, kode: jo.kodeQr, urut: i + 1, proses: l.proses, area: l.tahap, ditolak: false, alasan: null,
          mesinIds: l.mesinIds, qtyBaik: null, qtyReject: null,
        };
        return [
          l.diterimaAt && { ...dasar, at: l.diterimaAt, aksi: 'terima', oleh: l.diterimaOleh },
          l.selesaiAt && { ...dasar, at: l.selesaiAt, aksi: 'serah', oleh: l.diserahkanOleh, qtyBaik: l.qtyBaik, qtyReject: l.qtyReject },
        ].filter(Boolean);
      }),
    );
    return catatan.sort((a, b) => a.at.localeCompare(b.at));
  }

  /** @param {Date} now */
  function buatDataContoh(now) {
    const hariIni = Domain.tanggalKey(now);
    const jamLalu = (n) => new Date(now.getTime() - n * JAM_MS).toISOString();

    /** [proses, status?]; status: { terima: jam lalu, serah?: jam lalu, mesin?, baik?, reject? } */
    const langkah = ([proses, s]) => {
      const { tahap } = PROSES.find((p) => p.nama === proses);
      const dasar = Domain.langkahBaru(proses, tahap);
      if (!s) return dasar;
      const diterima = { ...dasar, status: 'dikerjakan', diterimaOleh: TL_AREA[tahap], diterimaAt: jamLalu(s.terima), mesinIds: s.mesin || [] };
      if (s.serah === undefined) return diterima;
      return {
        ...diterima, status: 'selesai', diserahkanOleh: TL_AREA[tahap], selesaiAt: jamLalu(s.serah),
        qtyBaik: s.baik ?? null, qtyReject: s.baik === undefined ? null : s.reject || 0,
      };
    };
    const jo = ([noJo, kodeQr, noSo, customer, item, qty, hari, pentingSales], rute, kesiapan = {}) => ({
      noJo, kodeQr, noSo, customer, item, qty, pentingSales,
      tglKirim: Domain.tambahHari(hariIni, hari),
      pentingPpic: null,
      kesiapan: { material: true, plat: true, sampel: true, ...kesiapan },
      langkah: rute.map(langkah),
      dokumen: null,
      terkirimAt: null,
      dibuatAt: jamLalu(72),
    });
    const plat = (terima, serah) => ['Plat', { terima, serah }];

    const daftarJo = [
      jo(['JO-0098', 'A3KX7P', 'SO-1201', 'Customer F', 'Care label', 80000, 10, false], [
        plat(60, 55),
        ['Flexo', { terima: 50, serah: 30, mesin: ['flexo-2'], baik: 79200, reject: 800 }],
        ['Hot Cut', { terima: 28, serah: 20, mesin: ['hotcut-1'], baik: 78900, reject: 300 }],
        ['QC', { terima: 18, serah: 3, mesin: ['qc-1'], baik: 78800, reject: 100 }],
        ['Gudang', { terima: 2 }],
      ]),
      jo(['JO-0099', 'B9MQ4T', 'SO-1202', 'Customer E', 'Size label', 60000, -1, false], [
        plat(70, 66),
        ['Flexo', { terima: 64, serah: 40, mesin: ['flexo-2'], baik: 59500, reject: 500 }],
        ['Slitting', { terima: 38, serah: 12, mesin: ['slitting-1'], baik: 59300, reject: 200 }],
        ['QC', { terima: 1, mesin: ['qc-1'] }], ['Gudang'],
      ]),
      jo(['JO-0101', 'C5RW8H', 'SO-1203', 'Customer B', 'Printed label', 150000, 2, true], [
        plat(30, 26),
        ['Flexo', { terima: 24, serah: 4, mesin: ['flexo-1', 'flexo-2'], baik: 148500, reject: 1500 }],
        ['Hot Cut', { terima: 1, mesin: ['hotcut-1'] }], ['QC'], ['Gudang'],
      ]),
      jo(['JO-0102', 'D7YN2V', 'SO-1204', 'Customer A', 'Care label satin', 250000, 3, true], [
        plat(12, 6), ['Flexo', { terima: 2, mesin: ['flexo-1'] }], ['Hot Cut'], ['QC'], ['Gudang'],
      ]),
      jo(['JO-0103', 'E4GZ6J', 'SO-1205', 'Customer C', 'Size label', 300000, 22, true], [
        plat(9, 5), ['Flexo'], ['Slitting'], ['Hot Cut'], ['QC'], ['Gudang'],
      ]),
      jo(['JO-0104', 'F8LB3S', 'SO-1206', 'Customer D', 'Woven label', 40000, 4, false], [
        ['Woven', { terima: 3.5, mesin: ['woven-1'] }], ['Hot Cut'], ['QC'], ['Gudang'],
      ]),
      jo(['JO-0105', 'G2VC9D', 'SO-1207', 'Customer B', 'Woven label logo', 30000, 18, false], [
        ['Woven'], ['Hot Cut'], ['QC'], ['Gudang'],
      ]),
      jo(['JO-0106', 'H6TK5N', 'SO-1208', 'Customer E', 'Printed label', 50000, 2, false], [
        ['Plat', { terima: 1 }], ['Flexo'], ['Hot Cut'], ['QC'], ['Gudang'],
      ], { plat: false }),
      jo(['JO-0107', 'J3PF7R', 'SO-1209', 'Customer C', 'Hang tag', 20000, 12, true], [
        ['Hang Tag'], ['QC'], ['Gudang'],
      ], { material: false }),
      jo(['JO-0109', 'K9XD4W', 'SO-1210', 'Customer A', 'Care label nylon', 100000, 25, false], [
        ['Plat'], ['Flexo'], ['Hot Cut'], ['QC'], ['Gudang'],
      ], { plat: false }),
    ];

    return { versi: VERSI_DATA, proses: PROSES, mesin: MESIN, jo: daftarJo, riwayat: riwayatDariLangkah(daftarJo) };
  }

  return { VERSI_DATA, MESIN, PROSES, AKUN_DEMO, buatDataContoh };
});
