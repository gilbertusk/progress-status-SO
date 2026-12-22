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
        tahap: (proses.get(m.proses) || { tahap: null }).tahap,
        kapasitasPerJam: Number(m.kapasitas_per_jam),
      }));
  }

  function keLangkah(l, nama, tahap) {
    return {
      proses: l.proses,
      tahap: tahap(l.proses),
      status: l.status,
      mesinIds: daftar(l.mesin_ids),
      diterimaOleh: nama(l.diterima_oleh),
      diterimaAt: l.diterima_at || null,
      diserahkanOleh: nama(l.diserahkan_oleh),
      selesaiAt: l.selesai_at || null,
      qtyBaik: angkaAtauNull(l.qty_baik),
      qtyReject: angkaAtauNull(l.qty_reject),
    };
  }

  function keDokumen(j) {
    const material = [...daftar(j.jo_material)].sort((a, b) => a.urut - b.urut);
    const rincian = [...daftar(j.jo_item)].sort((a, b) => a.urut - b.urut);
    const adaIsi = [j.no_po, j.kode_item, j.ukuran, j.spec, j.catatan, j.tgl_jo, j.nama_file_pdf].some(Boolean);
    if (!adaIsi && !material.length && !rincian.length) return null;
    return {
      namaFile: j.nama_file_pdf || '',
      noPo: j.no_po || '',
      kodeItem: j.kode_item || '',
      ukuran: j.ukuran || '',
      spec: j.spec || '',
      catatan: j.catatan || '',
      tglJo: j.tgl_jo || null,
      rincian: rincian.map((r) => ({ kode: r.kode, nama: r.nama, ukuran: r.ukuran, qty: angkaAtauNull(r.qty) })),
      material: material.map((m) => ({ kode: m.kode, nama: m.nama, jumlah: angkaAtauNull(m.jumlah), satuan: m.satuan })),
    };
  }

  function keJo(j, nama, tahap) {
    return {
      noJo: j.no_jo,
      kodeQr: j.kode_qr,
      noSo: j.no_so,
      customer: j.customer,
      item: j.item,
      qty: Number(j.qty),
      tglKirim: j.tgl_kirim,
      pentingSales: Boolean(j.penting_sales),
      pentingPpic: j.penting_ppic === null || j.penting_ppic === undefined ? null : Boolean(j.penting_ppic),
      kesiapan: { material: Boolean(j.siap_material), plat: Boolean(j.siap_plat), sampel: Boolean(j.siap_sampel) },
      langkah: [...daftar(j.langkah)].sort((a, b) => a.urut - b.urut).map((l) => keLangkah(l, nama, tahap)),
      dokumen: keDokumen(j),
      terkirimAt: j.terkirim_at || null,
      dibuatAt: j.dibuat_at,
    };
  }

  function keRiwayat(r, nama) {
    return {
      at: r.at,
      noJo: r.no_jo || null,
      kode: r.kode,
      urut: angkaAtauNull(r.urut),
      proses: r.proses || null,
      area: r.area,
      aksi: r.aksi,
      oleh: nama(r.oleh),
      ditolak: Boolean(r.ditolak),
      alasan: r.alasan || null,
      mesinIds: daftar(r.mesin_ids),
      qtyBaik: angkaAtauNull(r.qty_baik),
      qtyReject: angkaAtauNull(r.qty_reject),
    };
  }

  /**
   * @param {{ proses, mesin, profil, jo, riwayat }} baris hasil query Supabase
   * @returns {object} state berbentuk sama dengan mode demo
   */
  function keState(baris) {
    const nama = petaNama(baris.profil);
    const proses = [...daftar(baris.proses)].sort((a, b) => a.urut - b.urut).map((p) => ({ nama: p.nama, tahap: p.tahap }));
    const petaTahap = new Map(proses.map((p) => [p.nama, p.tahap]));
    const tahap = (n) => petaTahap.get(n) || null;
    return {
      proses,
      mesin: keMesin(baris),
      jo: daftar(baris.jo)
        .map((j) => keJo(j, nama, tahap))
        .sort((a, b) => String(a.dibuatAt).localeCompare(String(b.dibuatAt)) || a.noJo.localeCompare(b.noJo)),
      riwayat: [...daftar(baris.riwayat)].sort((a, b) => a.id - b.id).map((r) => keRiwayat(r, nama)),
    };
  }

  /** Jawaban RPC scan_jo; RPC lain tidak mengirim hasil (berhasil bila tanpa galat). */
  function keHasil(data) {
    if (!data || typeof data !== 'object' || typeof data.ok !== 'boolean') return { ok: true, pesan: '', duplikat: false };
    return { ok: data.ok, pesan: data.pesan || '', duplikat: data.duplikat === true };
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
      rute: daftar(input.langkah).map((l) => l.proses),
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
        rincian: daftar(d.rincian).map((r) => ({ kode: r.kode, nama: r.nama, ukuran: r.ukuran, qty: r.qty })),
        material: daftar(d.material).map((m) => ({ kode: m.kode, nama: m.nama, jumlah: m.jumlah, satuan: m.satuan })),
      },
    };
  }

  const bulatAtauNull = (v) => (Number.isInteger(v) ? v : null);

  /** Perintah scan -> argumen RPC scan_jo. Pelaku tidak dikirim: server memakai akun yang masuk. */
  function scanKeRpc(p) {
    return {
      p_kode: p.kode,
      p_area: p.area,
      p_aksi: p.aksi,
      p_urut: bulatAtauNull(p.urut),
      p_mesin_ids: Array.isArray(p.mesinIds) ? p.mesinIds : null,
      p_qty_baik: bulatAtauNull(p.qtyBaik),
      p_qty_reject: bulatAtauNull(p.qtyReject),
    };
  }

  const RPC = {
    buatJo: (d) => ['buat_jo', { p: joKeRpc(d) }],
    aturKesiapan: ({ noJo, kunci, nilai }) => ['atur_kesiapan', { p_no_jo: noJo, p_kunci: kunci, p_nilai: nilai }],
    aturPenting: ({ noJo, nilai }) => ['atur_penting', { p_no_jo: noJo, p_nilai: nilai }],
    scan: (p) => ['scan_jo', scanKeRpc(p)],
  };

  /** Nama aksi layar -> [nama fungsi RPC, argumen]. */
  function aksiKeRpc(nama, argumen) {
    if (!Object.hasOwn(RPC, nama)) throw new Error(`Aksi ${nama} tidak dikenal.`);
    return RPC[nama](argumen || {});
  }

  /** Login memakai NIK; Supabase Auth butuh email, jadi dibentuk dari NIK. */
  function emailDariNik(nik, domain) {
    const bersih = String(nik || '').trim();
    if (!POLA_NIK.test(bersih)) throw new Error('NIK wajib diisi (huruf/angka saja).');
    return `${bersih.toLowerCase()}@${domain}`;
  }

  const PESAN_KHUSUS = [
    [/invalid login credentials/i, 'NIK atau PIN salah.'],
    [/failed to fetch|networkerror|network request failed|load failed/i, 'Tidak terhubung ke server. Periksa koneksi internet.'],
    [/jwt expired|invalid jwt/i, 'Sesi login habis. Silakan masuk lagi.'],
    [/out of range for type integer/i, 'Angka terlalu besar.'],
    [/permission denied/i, 'Akun ini tidak punya izin untuk tindakan tersebut.'],
  ];

  /** Pesan galat Supabase/RPC yang bisa ditampilkan ke pengguna. */
  function pesanGalat(galat) {
    const pesan = galat && typeof galat.message === 'string' ? galat.message : '';
    if (!pesan) return 'Terjadi galat yang tidak dikenal.';
    const khusus = PESAN_KHUSUS.find(([pola]) => pola.test(pesan));
    return khusus ? khusus[1] : pesan;
  }

  return { keState, keHasil, joKeRpc, scanKeRpc, aksiKeRpc, emailDariNik, pesanGalat };
});
