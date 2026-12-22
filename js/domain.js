/*
 * Logika inti tracking JO dengan QR.
 * Murni (tanpa DOM, tanpa mengubah data masukan) supaya bisa dites di Node.
 * Aturan yang sama dijaga server di supabase/migrations/*_logika.sql.
 *
 * Setiap JO punya rute sendiri. Tiap langkah: MENUNGGU -(TERIMA)-> DIKERJAKAN -(SERAH)-> SELESAI.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Domain = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Tanggal kirim sejauh ini (hari) atau kurang dianggap mendesak. */
  const AMBANG_MENDESAK_HARI = 7;
  /** Baik + reject boleh melebihi qty yang diterima sebanyak ini (persen). */
  const TOLERANSI_QTY_PERSEN = 5;
  /** Scan yang sama dalam jangka ini dihitung satu kali. */
  const JENDELA_SCAN_GANDA_MS = 60000;
  const BATAS_RIWAYAT = 500;
  const BATAS_TEKS_DOKUMEN = 500;
  const BATAS_MATERIAL_DOKUMEN = 200;
  const PANJANG_KODE_QR = 6;
  /** 32 karakter tanpa I, O, 0, 1 yang mudah tertukar saat diketik. */
  const HURUF_KODE_QR = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const MS_PER_HARI = 86400000;
  const PERINGKAT_PRIORITAS = { P1: 1, P2: 2, P3: 3, P4: 4 };
  const PROSES_PLAT = 'Plat';
  const PROSES_QC = 'QC';
  const PROSES_GUDANG = 'Gudang';
  const AREA = Object.freeze({ plat: 'Plat', cetak: 'Cetak / Tenun', finishing: 'Finishing', qc: 'QC', gudang: 'Gudang' });
  const KESIAPAN_LABEL = { material: 'Material', plat: 'Plat/film', sampel: 'Master sampel' };
  const AKSI_LABEL = { cek: 'SCAN', terima: 'TERIMA', mesin: 'PILIH MESIN', serah: 'SERAH' };
  const STATUS_LABEL = { menunggu: 'Menunggu', dikerjakan: 'Dikerjakan', selesai: 'Selesai' };

  /** Peran yang boleh melakukan tiap hal (dijaga ulang oleh server). */
  const HAK = {
    scan: ['tl_area', 'master'],
    inputJo: ['admin_ppic', 'master'],
    kesiapan: ['admin_ppic', 'master'],
    prioritas: ['ppic', 'master'],
  };

  // ---------------------------------------------------------------- tanggal

  const pad2 = (n) => String(n).padStart(2, '0');

  /** @param {Date} date @returns {string} YYYY-MM-DD menurut jam lokal */
  function tanggalKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function keyKeUtc(key) {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }

  /** @returns {number} jumlah hari dari `dariKey` ke `keKey` */
  function selisihHari(dariKey, keKey) {
    return Math.round((keyKeUtc(keKey) - keyKeUtc(dariKey)) / MS_PER_HARI);
  }

  function tambahHari(key, n) {
    const d = new Date(keyKeUtc(key) + n * MS_PER_HARI);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }

  function isTanggalKeyValid(key) {
    return typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && tambahHari(key, 0) === key;
  }

  // -------------------------------------------------------------- hak akses

  /** Tanpa pengguna = mode demo, semua boleh. */
  const boleh = (pengguna, hal) => !pengguna || HAK[hal].includes(pengguna.peran);

  function bolehScan(pengguna, area) {
    if (!pengguna || pengguna.peran === 'master') return true;
    return boleh(pengguna, 'scan') && (pengguna.area || []).includes(area);
  }

  /** Area scan untuk akun yang memegang beberapa area: ikut posisi JO bila area itu miliknya. */
  function areaUntukScan(state, masukan, daftarArea, areaSemula) {
    const jo = cariJoDariScan(state, masukan);
    const l = jo && langkahAktif(jo);
    return l && daftarArea.includes(l.tahap) ? l.tahap : areaSemula;
  }

  // -------------------------------------------------------------- prioritas

  const sisaHari = (jo, hariIni) => selisihHari(hariIni, jo.tglKirim);

  /** Keputusan PPIC menang; selama belum diputuskan, ikut pengajuan Sales. */
  function isPenting(jo) {
    return jo.pentingPpic === null || jo.pentingPpic === undefined ? Boolean(jo.pentingSales) : Boolean(jo.pentingPpic);
  }

  const isMendesak = (jo, hariIni) => sisaHari(jo, hariIni) <= AMBANG_MENDESAK_HARI;

  /** @returns {'P1'|'P2'|'P3'|'P4'} */
  function hitungPrioritas(jo, hariIni) {
    const penting = isPenting(jo);
    const mendesak = isMendesak(jo, hariIni);
    if (penting && mendesak) return 'P1';
    if (penting) return 'P2';
    if (mendesak) return 'P3';
    return 'P4';
  }

  const isTelat = (jo, hariIni) => !jo.terkirimAt && sisaHari(jo, hariIni) < 0;

  function urutkanOtomatis(daftarJo, hariIni) {
    const peringkat = (jo) => PERINGKAT_PRIORITAS[hitungPrioritas(jo, hariIni)];
    return [...daftarJo].sort(
      (a, b) => peringkat(a) - peringkat(b) || a.tglKirim.localeCompare(b.tglKirim) || a.noJo.localeCompare(b.noJo),
    );
  }

  // ---------------------------------------------------------------- status

  const indeksLangkahAktif = (jo) => jo.langkah.findIndex((l) => l.status !== 'selesai');

  function langkahAktif(jo) {
    const idx = indeksLangkahAktif(jo);
    return idx === -1 ? null : jo.langkah[idx];
  }

  /** Kesiapan yang belum ada untuk langkah sekarang. Area Plat justru yang membuat plat, jadi plat tidak dituntut di sana. */
  function kurangKesiapan(jo) {
    const l = langkahAktif(jo);
    return Object.keys(KESIAPAN_LABEL)
      .filter((k) => jo.kesiapan[k] !== true && !(k === 'plat' && l && l.tahap === 'plat'))
      .map((k) => KESIAPAN_LABEL[k]);
  }

  const isSiap = (jo) => kurangKesiapan(jo).length === 0;

  /** @returns {'terkirim'|'belum-siap'|'menunggu'|'dikerjakan'} */
  function statusJo(jo) {
    const l = langkahAktif(jo);
    if (jo.terkirimAt || !l) return 'terkirim';
    if (l.status === 'dikerjakan') return 'dikerjakan';
    return isSiap(jo) ? 'menunggu' : 'belum-siap';
  }

  /** Kolom papan = area langkah sekarang; JO yang sudah diserahkan tampil di area berikutnya. */
  function kolomPapan(jo) {
    const status = statusJo(jo);
    if (status === 'terkirim') return null;
    return status === 'belum-siap' ? status : langkahAktif(jo).tahap;
  }

  /** Alur milik satu JO beserta posisinya: lewat (selesai), sekarang, atau nanti. */
  function ringkasAlur(jo) {
    const aktif = indeksLangkahAktif(jo);
    const langkah = jo.langkah.map((l, i) => ({
      proses: l.proses,
      status: l.status,
      posisi: l.status === 'selesai' ? 'lewat' : i === aktif ? 'sekarang' : 'nanti',
    }));
    const selesai = langkah.filter((l) => l.status === 'selesai').length;
    return { langkah, selesai, total: langkah.length, tuntas: selesai === langkah.length };
  }

  /** Waktu (ISO) JO mulai berada di status sekarang: diterima, diserahkan proses sebelumnya, atau dibuat. */
  function sejakKapan(jo) {
    const idx = indeksLangkahAktif(jo);
    if (idx === -1) return jo.terkirimAt;
    if (jo.langkah[idx].status === 'dikerjakan') return jo.langkah[idx].diterimaAt;
    return idx > 0 ? jo.langkah[idx - 1].selesaiAt : jo.dibuatAt;
  }

  /** Qty yang masuk ke langkah ke-idx = hasil baik terakhir sebelumnya (Plat tidak dihitung pcs). */
  function qtyMasuk(jo, idx) {
    const sebelum = jo.langkah.slice(0, Math.max(0, idx)).filter((l) => Number.isInteger(l.qtyBaik));
    return sebelum.length ? sebelum[sebelum.length - 1].qtyBaik : jo.qty;
  }

  const batasQty = (qty) => Math.floor((qty * (100 + TOLERANSI_QTY_PERSEN)) / 100);

  const mesinUntuk = (state, proses) => state.mesin.filter((m) => m.proses === proses);

  function namaMesin(state, mesinId) {
    const mesin = state.mesin.find((m) => m.id === mesinId);
    return mesin ? mesin.nama : mesinId;
  }

  function langkahBaru(proses, tahap) {
    return {
      proses,
      tahap,
      status: 'menunggu',
      mesinIds: [],
      diterimaOleh: null,
      diterimaAt: null,
      diserahkanOleh: null,
      selesaiAt: null,
      qtyBaik: null,
      qtyReject: null,
    };
  }

  // ------------------------------------------------------------------ kode QR

  function buatKodeQr() {
    const acak = globalThis.crypto.getRandomValues(new Uint8Array(PANJANG_KODE_QR));
    return Array.from(acak, (n) => HURUF_KODE_QR[n % HURUF_KODE_QR.length]).join('');
  }

  /** Isi QR: alamat aplikasi + kode acak, tanpa data JO. */
  const alamatQr = (alamatAplikasi, kode) => `${String(alamatAplikasi).split(/[?#]/)[0]}#/j/${kode}`;

  /** "https://…/#/j/K7P2QX", "K7P2QX", atau No. JO -> kunci pencarian huruf besar. */
  function kodeDariScan(masukan) {
    const teksMasukan = String(masukan || '').trim();
    const cocok = /\/j\/([A-Za-z0-9]+)\/?$/.exec(teksMasukan);
    return (cocok ? cocok[1] : teksMasukan).toUpperCase();
  }

  function cariJoDariScan(state, masukan) {
    const kunci = kodeDariScan(masukan);
    if (!kunci) return null;
    return state.jo.find((j) => j.kodeQr === kunci) || state.jo.find((j) => j.noJo.toUpperCase() === kunci) || null;
  }

  // ------------------------------------------------------------------ scan

  const tolak = (pesan, jo = null, idx = -1) => ({ ok: false, pesan, jo, idx, aksi: [] });

  /** "Flexo (Cetak / Tenun)", tetapi cukup "QC" bila nama proses sama dengan areanya. */
  const lokasiLangkah = (l) => (l.proses === AREA[l.tahap] ? l.proses : `${l.proses} (${AREA[l.tahap]})`);

  function pesanSalahArea(jo, l) {
    const lokasi = lokasiLangkah(l);
    return l.status === 'dikerjakan'
      ? `${jo.noJo} masih dikerjakan di ${lokasi} dan belum di-scan SERAH. Barang tidak boleh pindah.`
      : `${jo.noJo} sekarang menunggu diterima di ${lokasi}, bukan di area ini.`;
  }

  /** Aksi apa yang boleh untuk JO ini di area ini? */
  function cekScan(state, area, masukan) {
    const kunci = kodeDariScan(masukan);
    if (!kunci) return tolak('Scan QR atau ketik No. JO dulu.');
    const jo = cariJoDariScan(state, masukan);
    if (!jo) return tolak(`JO dengan kode ${kunci} tidak ditemukan.`);
    if (statusJo(jo) === 'terkirim') return tolak(`${jo.noJo} sudah dikirim.`, jo);
    const idx = indeksLangkahAktif(jo);
    const l = jo.langkah[idx];
    if (l.tahap !== area) return tolak(pesanSalahArea(jo, l), jo, idx);
    if (l.status === 'dikerjakan') return { ok: true, pesan: '', jo, idx, aksi: ['mesin', 'serah'] };
    const kurang = kurangKesiapan(jo);
    if (kurang.length) return tolak(`${jo.noJo} belum siap (kurang: ${kurang.join(', ')}).`, jo, idx);
    return { ok: true, pesan: '', jo, idx, aksi: ['terima'] };
  }

  function langkahMesin(state, l, mesinIds) {
    const pilihan = [...new Set(Array.isArray(mesinIds) ? mesinIds : [])];
    const sah = new Set(mesinUntuk(state, l.proses).map((m) => m.id));
    if (!pilihan.length || pilihan.some((id) => !sah.has(id))) throw new Error(`Pilih mesin untuk proses ${l.proses}.`);
    return { ...l, mesinIds: pilihan };
  }

  function langkahSerah(state, jo, idx, perintah, waktu) {
    const l = jo.langkah[idx];
    const dasar = { ...l, status: 'selesai', diserahkanOleh: perintah.oleh, selesaiAt: waktu };
    if (l.tahap === 'plat') return dasar;
    if (mesinUntuk(state, l.proses).length && !l.mesinIds.length) throw new Error('Pilih mesin yang dipakai dulu sebelum SERAH.');
    const { qtyBaik, qtyReject } = perintah;
    if (!Number.isInteger(qtyBaik) || qtyBaik <= 0) throw new Error('Qty baik harus angka bulat lebih dari 0.');
    if (!Number.isInteger(qtyReject) || qtyReject < 0) throw new Error('Reject harus angka bulat, minimal 0.');
    const masuk = qtyMasuk(jo, idx);
    if (qtyBaik + qtyReject > batasQty(masuk)) {
      throw new Error(`Baik + reject (${qtyBaik + qtyReject}) melebihi qty diterima ${masuk} + toleransi ${TOLERANSI_QTY_PERSEN}%.`);
    }
    return { ...dasar, qtyBaik, qtyReject };
  }

  function langkahSetelah(state, cek, perintah, waktu) {
    const l = cek.jo.langkah[cek.idx];
    if (perintah.aksi === 'mesin') return langkahMesin(state, l, perintah.mesinIds);
    if (perintah.aksi === 'serah') return langkahSerah(state, cek.jo, cek.idx, perintah, waktu);
    const mesin = mesinUntuk(state, l.proses);
    return {
      ...l,
      status: 'dikerjakan',
      diterimaOleh: perintah.oleh,
      diterimaAt: waktu,
      mesinIds: mesin.length === 1 ? [mesin[0].id] : [],
    };
  }

  const gantiJo = (state, joBaru) => state.jo.map((j) => (j.noJo === joBaru.noJo ? joBaru : j));
  const tambahRiwayat = (state, catatan) => [...state.riwayat, catatan].slice(-BATAS_RIWAYAT);
  const masihBaru = (catatan, now) => now.getTime() - Date.parse(catatan.at) < JENDELA_SCAN_GANDA_MS;

  function isScanGanda(state, jo, perintah, now) {
    if (!jo || !['terima', 'serah'].includes(perintah.aksi)) return false;
    const terakhir = state.riwayat.findLast((r) => r.noJo === jo.noJo && !r.ditolak && r.aksi !== 'mesin');
    return Boolean(terakhir) && terakhir.aksi === perintah.aksi && terakhir.area === perintah.area &&
      (perintah.urut === undefined || terakhir.urut === perintah.urut) && masihBaru(terakhir, now);
  }

  function catatTolakan(state, catatan, now) {
    const sama = (r) =>
      r.ditolak && ['kode', 'aksi', 'area', 'alasan', 'oleh'].every((k) => r[k] === catatan[k]) && masihBaru(r, now);
    return state.riwayat.some(sama) ? state : { ...state, riwayat: tambahRiwayat(state, catatan) };
  }

  /**
   * Satu scan TL area. aksi: 'cek' | 'terima' | 'mesin' | 'serah'.
   * perintah.urut = nomor langkah (1..n) yang dilihat TL; ditolak bila JO sudah berpindah langkah sejak itu.
   * Penolakan tidak melempar galat, supaya tetap bisa dicatat beserta alasannya.
   * @returns {{ state: object, hasil: { ok: boolean, pesan: string, duplikat: boolean } }}
   */
  function prosesScan(state, perintah, now) {
    if (!teks(perintah.oleh)) throw new Error('Pilih nama TL dulu.');
    if (!Object.hasOwn(AREA, perintah.area)) throw new Error(`Area ${perintah.area} tidak dikenal.`);
    if (!Object.hasOwn(AKSI_LABEL, perintah.aksi)) throw new Error(`Aksi ${perintah.aksi} tidak dikenal.`);

    const cek = cekScan(state, perintah.area, perintah.kode);
    if (isScanGanda(state, cek.jo, perintah, now)) return { state, hasil: { ok: true, pesan: '', duplikat: true } };

    const waktu = now.toISOString();
    const catatan = {
      at: waktu,
      noJo: cek.jo ? cek.jo.noJo : null,
      kode: kodeDariScan(perintah.kode),
      urut: cek.idx >= 0 ? cek.idx + 1 : null,
      proses: cek.idx >= 0 ? cek.jo.langkah[cek.idx].proses : null,
      area: perintah.area,
      aksi: perintah.aksi,
      oleh: perintah.oleh,
      ditolak: false,
      alasan: null,
      mesinIds: [],
      qtyBaik: null,
      qtyReject: null,
    };
    try {
      if (!cek.ok) throw new Error(cek.pesan);
      if (perintah.aksi === 'cek') return { state, hasil: { ok: true, pesan: '', duplikat: false } };
      if (perintah.urut !== undefined && perintah.urut !== cek.idx + 1) {
        throw new Error(`${cek.jo.noJo} sudah pindah langkah sejak layar ini dibuka. Scan ulang.`);
      }
      if (!cek.aksi.includes(perintah.aksi)) {
        const status = STATUS_LABEL[cek.jo.langkah[cek.idx].status].toUpperCase();
        throw new Error(`${AKSI_LABEL[perintah.aksi]} tidak berlaku: ${cek.jo.noJo} berstatus ${status}.`);
      }
      const l = langkahSetelah(state, cek, perintah, waktu);
      const selesai = l.status === 'selesai';
      const joBaru = {
        ...cek.jo,
        langkah: cek.jo.langkah.map((x, i) => (i === cek.idx ? l : x)),
        kesiapan: selesai && l.tahap === 'plat' ? { ...cek.jo.kesiapan, plat: true } : cek.jo.kesiapan,
        terkirimAt: selesai && cek.idx === cek.jo.langkah.length - 1 ? waktu : null,
      };
      const riwayat = tambahRiwayat(state, { ...catatan, mesinIds: l.mesinIds, qtyBaik: l.qtyBaik, qtyReject: l.qtyReject });
      return { state: { ...state, jo: gantiJo(state, joBaru), riwayat }, hasil: { ok: true, pesan: '', duplikat: false } };
    } catch (err) {
      const pesan = err.message;
      return {
        state: catatTolakan(state, { ...catatan, ditolak: true, alasan: pesan }, now),
        hasil: { ok: false, pesan, duplikat: false },
      };
    }
  }

  // -------------------------------------------------------------- input JO

  const teks = (v) => String(v === null || v === undefined ? '' : v).trim();

  /** Gudang selalu ditambahkan sistem sebagai langkah terakhir, jadi tidak boleh diisi di rute. */
  function validasiLangkah(state, langkah) {
    const nama = langkah.map((l) => l.proses);
    if (!nama.length) return 'Rute minimal satu proses.';
    const asing = nama.find((n) => !state.proses.some((p) => p.nama === n));
    if (asing !== undefined) return `Proses "${asing}" tidak dikenal.`;
    if (nama.includes(PROSES_GUDANG)) return 'Gudang ditambahkan otomatis di akhir rute.';
    if (nama.lastIndexOf(PROSES_PLAT) > 0) return 'Plat hanya boleh di awal rute.';
    if (nama[nama.length - 1] !== PROSES_QC) return 'Rute harus diakhiri QC.';
    return null;
  }

  /** @returns {{ ok: boolean, errors: Record<string, string> }} */
  function validasiJoBaru(input, state, hariIni) {
    const noJo = teks(input.noJo).toUpperCase();
    const cek = {
      noJo: !noJo
        ? 'No. JO wajib diisi.'
        : state.jo.some((j) => j.noJo.toUpperCase() === noJo) && `${noJo} sudah ada.`,
      noSo: !teks(input.noSo) && 'No. SO wajib diisi.',
      customer: !teks(input.customer) && 'Customer wajib diisi.',
      item: !teks(input.item) && 'Item wajib diisi.',
      qty: !(Number.isInteger(input.qty) && input.qty > 0) && 'Qty harus angka bulat lebih dari 0.',
      tglKirim: !isTanggalKeyValid(input.tglKirim)
        ? 'Tanggal kirim wajib diisi.'
        : input.tglKirim < hariIni && 'Tanggal kirim sudah lewat.',
      langkah: validasiLangkah(state, Array.isArray(input.langkah) ? input.langkah : []),
    };
    const errors = Object.fromEntries(Object.entries(cek).filter(([, pesan]) => Boolean(pesan)));
    return { ok: Object.keys(errors).length === 0, errors };
  }

  const teksPendek = (v) => teks(v).slice(0, BATAS_TEKS_DOKUMEN);

  /** Salinan bersih data tambahan dari PDF JO (hanya kolom yang dikenal, panjang dibatasi). */
  function ringkasDokumen(dokumen) {
    if (!dokumen || typeof dokumen !== 'object') return null;
    const material = Array.isArray(dokumen.material) ? dokumen.material.slice(0, BATAS_MATERIAL_DOKUMEN) : [];
    const rincian = Array.isArray(dokumen.rincian) ? dokumen.rincian.slice(0, BATAS_MATERIAL_DOKUMEN) : [];
    return {
      namaFile: teksPendek(dokumen.namaFile),
      noPo: teksPendek(dokumen.noPo),
      kodeItem: teksPendek(dokumen.kodeItem),
      ukuran: teksPendek(dokumen.ukuran),
      spec: teksPendek(dokumen.spec),
      catatan: teksPendek(dokumen.catatan),
      tglJo: isTanggalKeyValid(dokumen.tglJo) ? dokumen.tglJo : null,
      rincian: rincian.map((r) => ({
        kode: teksPendek(r && r.kode),
        nama: teksPendek(r && r.nama),
        ukuran: teksPendek(r && r.ukuran),
        qty: r && Number.isInteger(r.qty) ? r.qty : null,
      })),
      material: material.map((m) => ({
        kode: teksPendek(m && m.kode),
        nama: teksPendek(m && m.nama),
        jumlah: m && Number.isFinite(m.jumlah) ? m.jumlah : null,
        satuan: teksPendek(m && m.satuan),
      })),
    };
  }

  function kodeBelumDipakai(state, buatKode) {
    const terpakai = new Set(state.jo.map((j) => j.kodeQr));
    let kode = buatKode();
    while (terpakai.has(kode)) kode = buatKode();
    return kode;
  }

  function tambahJo(state, input, now, buatKode = buatKodeQr) {
    const { ok, errors } = validasiJoBaru(input, state, tanggalKey(now));
    if (!ok) {
      const galat = new Error(Object.values(errors)[0]);
      galat.errors = errors;
      throw galat;
    }
    const kesiapan = input.kesiapan || {};
    const tahap = (nama) => state.proses.find((p) => p.nama === nama).tahap;
    const jo = {
      noJo: teks(input.noJo).toUpperCase(),
      kodeQr: kodeBelumDipakai(state, buatKode),
      noSo: teks(input.noSo),
      customer: teks(input.customer),
      item: teks(input.item),
      qty: input.qty,
      tglKirim: input.tglKirim,
      pentingSales: Boolean(input.pentingSales),
      pentingPpic: null,
      kesiapan: { material: kesiapan.material === true, plat: kesiapan.plat === true, sampel: kesiapan.sampel === true },
      langkah: [...input.langkah.map((l) => l.proses), PROSES_GUDANG].map((nama) => langkahBaru(nama, tahap(nama))),
      dokumen: ringkasDokumen(input.dokumen),
      terkirimAt: null,
      dibuatAt: now.toISOString(),
    };
    return { ...state, jo: [...state.jo, jo] };
  }

  function nomorJoBerikutnya(state) {
    const terbesar = state.jo.reduce((maks, j) => {
      const cocok = /^JO-(\d+)$/i.exec(j.noJo);
      return cocok ? Math.max(maks, Number(cocok[1])) : maks;
    }, 0);
    return `JO-${String(terbesar + 1).padStart(4, '0')}`;
  }

  // ---------------------------------------------------------- keputusan PPIC

  function cariJo(state, noJo) {
    const jo = state.jo.find((j) => j.noJo === noJo);
    if (!jo) throw new Error(`JO ${noJo} tidak ditemukan.`);
    return jo;
  }

  function aturKesiapan(state, noJo, kunci, nilai) {
    if (!Object.hasOwn(KESIAPAN_LABEL, kunci)) throw new Error(`Kesiapan tidak dikenal: ${kunci}`);
    const jo = cariJo(state, noJo);
    if (jo.langkah.some((l) => l.status !== 'menunggu')) {
      throw new Error(`${noJo} sudah mulai diproses; kesiapan tidak bisa diubah lagi.`);
    }
    return { ...state, jo: gantiJo(state, { ...jo, kesiapan: { ...jo.kesiapan, [kunci]: Boolean(nilai) } }) };
  }

  /** null = kembali ikut pengajuan Sales. */
  function aturPentingPpic(state, noJo, penting) {
    const jo = cariJo(state, noJo);
    return { ...state, jo: gantiJo(state, { ...jo, pentingPpic: penting === null ? null : Boolean(penting) }) };
  }

  // ---------------------------------------------------------------- ringkas

  function daftarArea(state, area, hariIni) {
    const diArea = urutkanOtomatis(state.jo.filter((jo) => kolomPapan(jo) === area), hariIni);
    return {
      menunggu: diArea.filter((jo) => statusJo(jo) === 'menunggu'),
      dikerjakan: diArea.filter((jo) => statusJo(jo) === 'dikerjakan'),
    };
  }

  function ringkasanPapan(state, hariIni) {
    const aktif = state.jo.filter((j) => statusJo(j) !== 'terkirim');
    const jumlah = (status) => aktif.filter((j) => statusJo(j) === status).length;
    return {
      aktif: aktif.length,
      p1: aktif.filter((j) => hitungPrioritas(j, hariIni) === 'P1').length,
      telat: aktif.filter((j) => isTelat(j, hariIni)).length,
      belumSiap: jumlah('belum-siap'),
      menunggu: jumlah('menunggu'),
      dikerjakan: jumlah('dikerjakan'),
    };
  }

  return {
    AMBANG_MENDESAK_HARI,
    TOLERANSI_QTY_PERSEN,
    BATAS_TEKS_DOKUMEN,
    BATAS_MATERIAL_DOKUMEN,
    PROSES_PLAT,
    PROSES_QC,
    PROSES_GUDANG,
    AREA,
    KESIAPAN_LABEL,
    AKSI_LABEL,
    STATUS_LABEL,
    tanggalKey,
    selisihHari,
    tambahHari,
    isTanggalKeyValid,
    boleh,
    bolehScan,
    sisaHari,
    isPenting,
    isMendesak,
    hitungPrioritas,
    isTelat,
    urutkanOtomatis,
    indeksLangkahAktif,
    langkahAktif,
    kurangKesiapan,
    isSiap,
    statusJo,
    kolomPapan,
    ringkasAlur,
    sejakKapan,
    qtyMasuk,
    batasQty,
    mesinUntuk,
    namaMesin,
    langkahBaru,
    buatKodeQr,
    alamatQr,
    kodeDariScan,
    areaUntukScan,
    lokasiLangkah,
    cariJoDariScan,
    cekScan,
    prosesScan,
    validasiJoBaru,
    tambahJo,
    nomorJoBerikutnya,
    aturKesiapan,
    aturPentingPpic,
    daftarArea,
    ringkasanPapan,
  };
});
