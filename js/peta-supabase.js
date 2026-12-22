/*
 * Penerjemah antara baris database Supabase (snake_case) dan bentuk state prototipe
 * yang dipakai js/domain.js dan layar-layar. Murni: tanpa jaringan, dites di Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PetaSupabase = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const STASIUN_GUDANG = 'gudang';
  const TANPA_NAMA = '(tidak dikenal)';
  const POLA_NIK = /^[A-Za-z0-9._-]{1,40}$/;

  const angkaAtauNull = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  const daftar = (v) => (Array.isArray(v) ? v : []);

  function petaNama(profil) {
    const peta = new Map(daftar(profil).map((p) => [p.id, p.nama]));
    return (id) => (id ? peta.get(id) || TANPA_NAMA : null);
  }

  function keMesin(baris) {
    const proses = new Map(daftar(baris.proses).map((p) => [p.nama, p]));
    const urutProses = (m) => (proses.get(m.proses) || { urut: 999 }).urut;
    return daftar(baris.mesin)
      .filter((m) => m.aktif !== false)
      .sort((a, b) => urutProses(a) - urutProses(b) || a.id.localeCompare(b.id))
      .map((m) => ({
        id: m.id,
        nama: m.nama,
        proses: m.proses,
        tahap: (proses.get(m.proses) || { tahap: 'cetak' }).tahap,
        kapasitasPerJam: Number(m.kapasitas_per_jam),
      }));
  }

  function keLangkah(l, nama) {
    return {
      proses: l.proses,
      mesinId: l.mesin_id,
      status: l.status,
      operator: nama(l.operator_id),
      mulaiAt: l.mulai_at,
      jalanSejak: l.jalan_sejak,
      akumulasiMs: Number(l.akumulasi_ms) || 0,
      berhentiSejak: l.berhenti_sejak,
      alasanBerhenti: l.alasan_berhenti,
      selesaiAt: l.selesai_at,
      qtyBaik: angkaAtauNull(l.qty_baik),
      qtyReject: angkaAtauNull(l.qty_reject),
    };
  }

  function keDokumen(j) {
    const material = [...daftar(j.jo_material)].sort((a, b) => a.urut - b.urut);
    const adaIsi = [j.no_po, j.kode_item, j.ukuran, j.spec, j.catatan, j.tgl_jo, j.nama_file_pdf].some(Boolean);
    if (!adaIsi && !material.length) return null;
    return {
      namaFile: j.nama_file_pdf || '',
      noPo: j.no_po || '',
      kodeItem: j.kode_item || '',
      ukuran: j.ukuran || '',
      spec: j.spec || '',
      catatan: j.catatan || '',
      tglJo: j.tgl_jo || null,
      material: material.map((m) => ({ kode: m.kode, nama: m.nama, jumlah: angkaAtauNull(m.jumlah), satuan: m.satuan })),
    };
  }

  function keJo(j, nama) {
    return {
      noJo: j.no_jo,
      noSo: j.no_so,
      customer: j.customer,
      item: j.item,
      qty: Number(j.qty),
      tglKirim: j.tgl_kirim,
      pentingSales: Boolean(j.penting_sales),
      pentingTL: j.penting_tl === null || j.penting_tl === undefined ? null : Boolean(j.penting_tl),
      kesiapan: { material: Boolean(j.siap_material), plat: Boolean(j.siap_plat), sampel: Boolean(j.siap_sampel) },
      langkah: [...daftar(j.langkah)].sort((a, b) => a.urut - b.urut).map((l) => keLangkah(l, nama)),
      dokumen: keDokumen(j),
      terkirimAt: j.terkirim_at || null,
      dibuatAt: j.dibuat_at,
    };
  }

  function keRiwayat(r, nama) {
    return {
      at: r.at,
      noJo: r.no_jo,
      langkahIdx: r.urut === null || r.urut === undefined ? -1 : r.urut - 1,
      aksi: r.aksi,
      operator: nama(r.operator_id),
      stasiunId: r.mesin_id || STASIUN_GUDANG,
      alasan: r.alasan || null,
      qtyBaik: angkaAtauNull(r.qty_baik),
      qtyReject: angkaAtauNull(r.qty_reject),
    };
  }

  /**
   * @param {{ proses, mesin, profil, jo, riwayat, antrean, logUrutan }} baris hasil query Supabase
   * @returns {object} state berbentuk sama dengan prototipe
   */
  function keState(baris) {
    const nama = petaNama(baris.profil);
    const antrean = Object.fromEntries(
      daftar(baris.antrean).map((a) => [
        a.mesin_id,
        {
          tanggal: a.tanggal,
          urutan: daftar(a.urutan),
          p1: daftar(a.p1),
          ditetapkan: a.ditetapkan_oleh ? { oleh: nama(a.ditetapkan_oleh), at: a.ditetapkan_at } : null,
        },
      ]),
    );
    return {
      mesin: keMesin(baris),
      jo: daftar(baris.jo)
        .map((j) => keJo(j, nama))
        .sort((a, b) => String(a.dibuatAt).localeCompare(String(b.dibuatAt)) || a.noJo.localeCompare(b.noJo)),
      antrean,
      riwayat: [...daftar(baris.riwayat)].sort((a, b) => String(a.at).localeCompare(String(b.at))).map((r) => keRiwayat(r, nama)),
      logUrutan: [...daftar(baris.logUrutan)]
        .sort((a, b) => String(a.at).localeCompare(String(b.at)))
        .map((l) => ({ at: l.at, mesinId: l.mesin_id, oleh: nama(l.oleh), alasan: l.alasan, sebelum: daftar(l.sebelum), sesudah: daftar(l.sesudah) })),
    };
  }

  /** Isian form Input JO -> argumen RPC buat_jo. */
  function joKeRpc(input) {
    const kesiapan = input.kesiapan || {};
    const hasil = {
      no_jo: String(input.noJo || '').trim(),
      no_so: input.noSo,
      customer: input.customer,
      item: input.item,
      qty: input.qty,
      tgl_kirim: input.tglKirim,
      penting_sales: Boolean(input.pentingSales),
      siap_material: kesiapan.material === true,
      siap_plat: kesiapan.plat === true,
      siap_sampel: kesiapan.sampel === true,
      langkah: daftar(input.langkah).map((l) => ({ proses: l.proses, mesin_id: l.mesinId })),
    };
    const d = input.dokumen;
    if (!d) return hasil;
    return {
      ...hasil,
      dokumen: {
        nama_file: d.namaFile,
        no_po: d.noPo,
        kode_item: d.kodeItem,
        ukuran: d.ukuran,
        spec: d.spec,
        catatan: d.catatan,
        tgl_jo: d.tglJo,
        material: daftar(d.material).map((m) => ({ kode: m.kode, nama: m.nama, jumlah: m.jumlah, satuan: m.satuan })),
      },
    };
  }

  /** Perintah scan prototipe -> argumen RPC scan_aksi. */
  function scanKeRpc(p) {
    return {
      p_no_jo: p.noJo,
      p_stasiun: p.stasiunId,
      p_aksi: p.aksi,
      p_alasan: p.alasan || null,
      p_qty_baik: p.qtyBaik === undefined ? null : p.qtyBaik,
      p_qty_reject: p.qtyReject === undefined ? null : p.qtyReject,
    };
  }

  /** Tanggal 'YYYY-MM-DD' di zona waktu pabrik (sama dengan hari_ini() di database). */
  function tanggalDiZona(tanggal, zona) {
    const bagian = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(tanggal)
      .reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
    return `${bagian.year}-${bagian.month}-${bagian.day}`;
  }

  const RPC = {
    buatJo: (d) => ['buat_jo', { p: joKeRpc(d) }],
    aturKesiapan: ({ noJo, kunci, nilai }) => ['atur_kesiapan', { p_no_jo: noJo, p_kunci: kunci, p_nilai: nilai }],
    aturPentingTL: ({ noJo, nilai }) => ['atur_penting_tl', { p_no_jo: noJo, p_nilai: nilai }],
    scan: (p) => ['scan_aksi', scanKeRpc(p)],
    ubahUrutan: ({ mesinId, urutan, alasan }) => ['ubah_urutan', { p_mesin: mesinId, p_urutan: urutan, p_alasan: alasan }],
    tetapkanJadwal: ({ mesinId }) => ['tetapkan_jadwal', { p_mesin: mesinId }],
  };

  /** Nama aksi layar -> [nama fungsi RPC, argumen]. */
  function aksiKeRpc(nama, argumen) {
    if (!Object.hasOwn(RPC, nama)) throw new Error(`Aksi ${nama} tidak dikenal.`);
    return RPC[nama](argumen || {});
  }

  /** Login operator memakai NIK; Supabase Auth butuh email, jadi dibentuk dari NIK. */
  function emailDariNik(nik, domain) {
    const bersih = String(nik || '').trim();
    if (!POLA_NIK.test(bersih)) throw new Error('NIK wajib diisi (huruf/angka saja).');
    return `${bersih.toLowerCase()}@${domain}`;
  }

  const PESAN_KHUSUS = [
    [/invalid login credentials/i, 'NIK atau PIN salah.'],
    [/failed to fetch|networkerror|network request failed|load failed/i, 'Tidak terhubung ke server. Periksa koneksi internet.'],
    [/jwt expired|invalid jwt/i, 'Sesi login habis. Silakan masuk lagi.'],
    [/permission denied/i, 'Akun ini tidak punya izin untuk tindakan tersebut.'],
  ];

  /** Pesan galat Supabase/RPC yang bisa ditampilkan ke pengguna. */
  function pesanGalat(galat) {
    const pesan = galat && typeof galat.message === 'string' ? galat.message : '';
    if (!pesan) return 'Terjadi galat yang tidak dikenal.';
    const khusus = PESAN_KHUSUS.find(([pola]) => pola.test(pesan));
    return khusus ? khusus[1] : pesan;
  }

  return { keState, joKeRpc, scanKeRpc, aksiKeRpc, tanggalDiZona, emailDariNik, pesanGalat };
});
