/*
 * Logika inti papan produksi JO.
 * Murni (tanpa DOM, tanpa mengubah data masukan) supaya bisa dites di Node
 * dan dipakai ulang saat pindah ke server.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Domain = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Tanggal kirim sejauh ini (hari) atau kurang dianggap mendesak. */
  const AMBANG_MENDESAK_HARI = 7;
  /** Jam kerja efektif per hari (2 shift) untuk estimasi selesai. */
  const JAM_KERJA_PER_HARI = 16;
  const MIN_PANJANG_ALASAN = 5;
  const BATAS_RIWAYAT = 500;
  const BATAS_TEKS_DOKUMEN = 500;
  const BATAS_MATERIAL_DOKUMEN = 200;
  const STASIUN_GUDANG = 'gudang';
  const MS_PER_JAM = 3600000;
  const MS_PER_HARI = 86400000;
  const PERINGKAT_PRIORITAS = { P1: 1, P2: 2, P3: 3, P4: 4 };
  const KESIAPAN_LABEL = { material: 'Material', plat: 'Plat/film', sampel: 'Master sampel' };
  const AKSI_LABEL = { mulai: 'MULAI', berhenti: 'BERHENTI', lanjut: 'LANJUT', selesai: 'SELESAI', kirim: 'KIRIM' };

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

  // -------------------------------------------------------------- prioritas

  const sisaHari = (jo, hariIni) => selisihHari(hariIni, jo.tglKirim);

  /** Keputusan TL PPIC menang; selama belum diputuskan, ikut pengajuan Sales. */
  function isPenting(jo) {
    return jo.pentingTL === null || jo.pentingTL === undefined ? Boolean(jo.pentingSales) : Boolean(jo.pentingTL);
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

  // ---------------------------------------------------------------- status

  const isSiap = (jo) => Object.keys(KESIAPAN_LABEL).every((k) => jo.kesiapan[k] === true);

  const kurangKesiapan = (jo) =>
    Object.keys(KESIAPAN_LABEL).filter((k) => jo.kesiapan[k] !== true).map((k) => KESIAPAN_LABEL[k]);

  const indeksLangkahAktif = (jo) => jo.langkah.findIndex((l) => l.status !== 'selesai');

  function langkahAktif(jo) {
    const idx = indeksLangkahAktif(jo);
    return idx === -1 ? null : jo.langkah[idx];
  }

  /**
   * Alur proses milik satu JO beserta posisinya: lewat (selesai), sekarang, atau nanti.
   * @returns {{ langkah: {proses, status, posisi}[], selesai: number, total: number, tuntas: boolean }}
   */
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

  /** @returns {'belum-siap'|'antre'|'proses'|'siap-kirim'|'terkirim'} */
  function statusJo(jo) {
    if (jo.terkirimAt) return 'terkirim';
    if (!isSiap(jo)) return 'belum-siap';
    const idx = indeksLangkahAktif(jo);
    if (idx === -1) return 'siap-kirim';
    if (idx === 0 && jo.langkah[0].status === 'menunggu') return 'antre';
    return 'proses';
  }

  const cariMesin = (state, mesinId) => state.mesin.find((m) => m.id === mesinId) || null;

  function namaMesin(state, mesinId) {
    const mesin = cariMesin(state, mesinId);
    return mesin ? mesin.nama : mesinId;
  }

  /** Kolom papan: JO yang menunggu proses berikutnya ikut kolom proses itu. */
  function kolomPapan(jo, state) {
    const status = statusJo(jo);
    if (status === 'terkirim') return null;
    if (status !== 'proses') return status;
    const mesin = cariMesin(state, langkahAktif(jo).mesinId);
    return mesin ? mesin.tahap : 'cetak';
  }

  /** Qty yang masuk ke langkah ke-idx = hasil baik langkah sebelumnya. */
  function qtyMasuk(jo, idx) {
    if (idx <= 0) return jo.qty;
    const sebelum = jo.langkah[idx - 1];
    return Number.isInteger(sebelum.qtyBaik) ? sebelum.qtyBaik : jo.qty;
  }

  function durasiJalanMs(langkah, nowMs) {
    const berjalan = langkah.status === 'jalan' && langkah.jalanSejak ? nowMs - Date.parse(langkah.jalanSejak) : 0;
    return (langkah.akumulasiMs || 0) + Math.max(0, berjalan);
  }

  function langkahBaru(proses, mesinId) {
    return {
      proses,
      mesinId,
      status: 'menunggu',
      operator: null,
      mulaiAt: null,
      jalanSejak: null,
      akumulasiMs: 0,
      berhentiSejak: null,
      alasanBerhenti: null,
      selesaiAt: null,
      qtyBaik: null,
      qtyReject: null,
    };
  }

  // --------------------------------------------------------------- antrean

  function joDiMesin(state, mesinId) {
    return (
      state.jo.find((jo) => {
        if (jo.terkirimAt) return false;
        const l = langkahAktif(jo);
        return l !== null && l.mesinId === mesinId && (l.status === 'jalan' || l.status === 'berhenti');
      }) || null
    );
  }

  function kandidatAntrean(state, mesinId) {
    return state.jo.filter((jo) => {
      if (jo.terkirimAt || !isSiap(jo)) return false;
      const l = langkahAktif(jo);
      return l !== null && l.mesinId === mesinId && l.status === 'menunggu';
    });
  }

  function urutkanOtomatis(daftarJo, hariIni) {
    const peringkat = (jo) => PERINGKAT_PRIORITAS[hitungPrioritas(jo, hariIni)];
    return [...daftarJo].sort(
      (a, b) => peringkat(a) - peringkat(b) || a.tglKirim.localeCompare(b.tglKirim) || a.noJo.localeCompare(b.noJo),
    );
  }

  /** Urutan manual/ditetapkan hanya berlaku pada hari ia dibuat. */
  function urutanTersimpan(state, mesinId, hariIni) {
    const a = state.antrean[mesinId];
    if (!a || a.tanggal !== hariIni || !Array.isArray(a.urutan)) return null;
    return { urutan: a.urutan, p1: new Set(Array.isArray(a.p1) ? a.p1 : []) };
  }

  /**
   * JO yang menunggu di mesin, sesuai urutan kerja.
   * Tanpa urutan tersimpan hari ini: otomatis (prioritas, lalu tanggal kirim).
   * Dengan urutan tersimpan: JO baru P1 (termasuk yang naik jadi P1 setelah urutan disimpan)
   * menyela setelah P1 yang sudah di depan; JO baru lainnya masuk paling belakang.
   */
  function susunAntrean(state, mesinId, hariIni) {
    const kandidat = kandidatAntrean(state, mesinId);
    const tersimpan = urutanTersimpan(state, mesinId, hariIni);
    if (!tersimpan) return urutkanOtomatis(kandidat, hariIni);

    const isP1 = (jo) => hitungPrioritas(jo, hariIni) === 'P1';
    const naikJadiP1 = (jo) => isP1(jo) && !tersimpan.p1.has(jo.noJo);
    const peta = new Map(kandidat.map((jo) => [jo.noJo, jo]));
    const semuaTersimpan = tersimpan.urutan.filter((no) => peta.has(no)).map((no) => peta.get(no));
    const dasar = semuaTersimpan.filter((jo) => !naikJadiP1(jo));
    const baru = [
      ...kandidat.filter((jo) => !tersimpan.urutan.includes(jo.noJo)),
      ...semuaTersimpan.filter(naikJadiP1),
    ];
    const posisiBukanP1 = dasar.findIndex((jo) => !isP1(jo));
    const batas = posisiBukanP1 === -1 ? dasar.length : posisiBukanP1;

    return [
      ...dasar.slice(0, batas),
      ...urutkanOtomatis(baru.filter(isP1), hariIni),
      ...dasar.slice(batas),
      ...urutkanOtomatis(baru.filter((jo) => !isP1(jo)), hariIni),
    ];
  }

  function infoAntrean(state, mesinId, hariIni) {
    const a = state.antrean[mesinId];
    const berlaku = Boolean(a && a.tanggal === hariIni);
    return {
      ditetapkan: berlaku ? a.ditetapkan : null,
      diubahManual: berlaku && Array.isArray(a.urutan),
    };
  }

  /**
   * Estimasi selesai tiap JO di mesin (yang sedang di mesin lebih dulu).
   * Durasi = qty masuk / kapasitas mesin, dikonversi ke kalender dengan JAM_KERJA_PER_HARI.
   */
  function estimasiAntrean(state, mesinId, now) {
    const mesin = cariMesin(state, mesinId);
    if (!mesin) return [];
    const nowMs = now.getTime();
    const faktorKalender = 24 / JAM_KERJA_PER_HARI;
    const diMesin = joDiMesin(state, mesinId);
    const daftar = [...(diMesin ? [diMesin] : []), ...susunAntrean(state, mesinId, tanggalKey(now))];

    return daftar.reduce((hasil, jo) => {
      const idx = indeksLangkahAktif(jo);
      const totalJam = qtyMasuk(jo, idx) / mesin.kapasitasPerJam;
      const sisaJam = Math.max(0, totalJam - durasiJalanMs(jo.langkah[idx], nowMs) / MS_PER_JAM);
      const jamKumulatif = (hasil.length ? hasil[hasil.length - 1].jamKumulatif : 0) + sisaJam;
      const selesaiMs = nowMs + jamKumulatif * faktorKalender * MS_PER_JAM;
      const selesaiKey = tanggalKey(new Date(selesaiMs));
      return [...hasil, { jo, sisaJam, jamKumulatif, selesaiMs, selesaiKey, berisiko: selesaiKey > jo.tglKirim }];
    }, []);
  }

  // ------------------------------------------------------------------ scan

  const gagal = (pesan, extra = {}) => ({ ok: false, pesan, jo: null, idx: -1, aksi: [], ...extra });
  const boleh = (jo, idx, aksi) => ({ ok: true, pesan: '', jo, idx, aksi });

  function pesanSalahMesin(state, jo, idx, stasiunId) {
    const l = jo.langkah[idx];
    const posisi = `${jo.noJo} sekarang di proses ${l.proses} (${namaMesin(state, l.mesinId)}).`;
    const dijadwalkanNanti = jo.langkah.slice(idx + 1).some((x) => x.mesinId === stasiunId);
    return dijadwalkanNanti
      ? `${posisi} Proses itu belum SELESAI, barang belum boleh pindah.`
      : `${posisi} JO ini tidak dijadwalkan di ${namaMesin(state, stasiunId)}.`;
  }

  function cekScanGudang(jo) {
    if (statusJo(jo) !== 'siap-kirim') {
      return gagal(`${jo.noJo} belum lolos semua proses (termasuk QC). Barang belum boleh masuk gudang.`, { jo });
    }
    return boleh(jo, -1, ['kirim']);
  }

  /** Validasi scan QR di stasiun tertentu dan tentukan tombol yang boleh muncul. */
  function cekScan(state, stasiunId, noJoMentah, hariIni) {
    const noJo = String(noJoMentah || '').trim().toUpperCase();
    if (!noJo) return gagal('Scan QR atau ketik No. JO dulu.');
    const jo = state.jo.find((j) => j.noJo.toUpperCase() === noJo);
    if (!jo) return gagal(`JO ${noJo} tidak ditemukan.`);
    if (jo.terkirimAt) return gagal(`${jo.noJo} sudah dikirim.`, { jo });
    if (stasiunId === STASIUN_GUDANG) return cekScanGudang(jo);
    if (!isSiap(jo)) {
      return gagal(`${jo.noJo} belum siap (kurang: ${kurangKesiapan(jo).join(', ')}). Belum boleh naik mesin.`, { jo });
    }

    const idx = indeksLangkahAktif(jo);
    if (idx === -1) return gagal(`Semua proses ${jo.noJo} sudah selesai. Bawa ke gudang.`, { jo });
    const langkah = jo.langkah[idx];
    if (langkah.mesinId !== stasiunId) return gagal(pesanSalahMesin(state, jo, idx, stasiunId), { jo, idx });
    if (langkah.status === 'jalan') return boleh(jo, idx, ['berhenti', 'selesai']);
    if (langkah.status === 'berhenti') return boleh(jo, idx, ['lanjut', 'selesai']);

    const sibuk = joDiMesin(state, stasiunId);
    if (sibuk) return gagal(`Mesin masih memproses ${sibuk.noJo}. SELESAI-kan dulu.`, { jo, idx });
    const giliran = susunAntrean(state, stasiunId, hariIni)[0];
    if (giliran && giliran.noJo !== jo.noJo) {
      return gagal(
        `Bukan giliran ${jo.noJo}. Giliran berikutnya: ${giliran.noJo}. Minta TL PPIC ubah urutan bila perlu.`,
        { jo, idx },
      );
    }
    return boleh(jo, idx, ['mulai']);
  }

  function validasiQty(nilai, label, harusPositif) {
    if (!Number.isInteger(nilai) || nilai < 0) throw new Error(`${label} harus angka bulat, minimal 0.`);
    if (harusPositif && nilai === 0) throw new Error(`${label} harus lebih dari 0.`);
    return nilai;
  }

  function ubahLangkah(lama, perintah, waktu, nowMs) {
    switch (perintah.aksi) {
      case 'mulai':
        return { langkah: { ...lama, status: 'jalan', operator: perintah.operator, mulaiAt: waktu, jalanSejak: waktu } };
      case 'lanjut':
        return {
          langkah: {
            ...lama,
            status: 'jalan',
            operator: perintah.operator,
            jalanSejak: waktu,
            berhentiSejak: null,
            alasanBerhenti: null,
          },
        };
      case 'berhenti': {
        const alasan = String(perintah.alasan || '').trim();
        if (!alasan) throw new Error('Pilih alasan BERHENTI dulu.');
        return {
          langkah: {
            ...lama,
            status: 'berhenti',
            akumulasiMs: durasiJalanMs(lama, nowMs),
            jalanSejak: null,
            berhentiSejak: waktu,
            alasanBerhenti: alasan,
          },
          catatan: { alasan },
        };
      }
      case 'selesai': {
        const qtyBaik = validasiQty(perintah.qtyBaik, 'Hasil baik', true);
        const qtyReject = validasiQty(perintah.qtyReject, 'Reject', false);
        return {
          langkah: {
            ...lama,
            status: 'selesai',
            operator: perintah.operator,
            akumulasiMs: durasiJalanMs(lama, nowMs),
            jalanSejak: null,
            berhentiSejak: null,
            alasanBerhenti: null,
            selesaiAt: waktu,
            qtyBaik,
            qtyReject,
          },
          catatan: { qtyBaik, qtyReject },
        };
      }
      default:
        throw new Error(`Aksi tidak dikenal: ${perintah.aksi}`);
    }
  }

  const gantiJo = (state, joBaru) => state.jo.map((j) => (j.noJo === joBaru.noJo ? joBaru : j));

  function simpanJo(state, joBaru, catatan) {
    return { ...state, jo: gantiJo(state, joBaru), riwayat: [...state.riwayat, catatan].slice(-BATAS_RIWAYAT) };
  }

  /**
   * Jalankan aksi scan (mulai/berhenti/lanjut/selesai/kirim). Selalu divalidasi ulang.
   * @returns state baru; melempar Error berisi pesan untuk operator bila ditolak.
   */
  function terapkanAksi(state, perintah, now) {
    if (!String(perintah.operator || '').trim()) throw new Error('Pilih operator dulu.');
    const cek = cekScan(state, perintah.stasiunId, perintah.noJo, tanggalKey(now));
    if (!cek.ok) throw new Error(cek.pesan);
    if (!cek.aksi.includes(perintah.aksi)) {
      throw new Error(`Aksi ${AKSI_LABEL[perintah.aksi] || perintah.aksi} tidak berlaku untuk ${cek.jo.noJo} saat ini.`);
    }

    const waktu = now.toISOString();
    const catatanDasar = {
      at: waktu,
      noJo: cek.jo.noJo,
      langkahIdx: cek.idx,
      aksi: perintah.aksi,
      operator: perintah.operator,
      stasiunId: perintah.stasiunId,
      alasan: null,
      qtyBaik: null,
      qtyReject: null,
    };
    if (perintah.aksi === 'kirim') return simpanJo(state, { ...cek.jo, terkirimAt: waktu }, catatanDasar);

    const { langkah, catatan } = ubahLangkah(cek.jo.langkah[cek.idx], perintah, waktu, now.getTime());
    const joBaru = { ...cek.jo, langkah: cek.jo.langkah.map((l, i) => (i === cek.idx ? langkah : l)) };
    return simpanJo(state, joBaru, { ...catatanDasar, ...catatan });
  }

  // -------------------------------------------------------------- input JO

  const teks = (v) => String(v === null || v === undefined ? '' : v).trim();

  function validasiLangkah(state, langkah) {
    if (langkah.length === 0) return 'Alur proses minimal satu proses.';
    const tidakCocok = langkah.some((l) => {
      const mesin = cariMesin(state, l.mesinId);
      return !mesin || mesin.proses !== l.proses;
    });
    if (tidakCocok) return 'Setiap proses harus punya mesin yang sesuai.';
    if (langkah[langkah.length - 1].proses !== 'QC') return 'Alur proses harus diakhiri QC.';
    return null;
  }

  /** @returns {{ ok: boolean, errors: Record<string, string> }} */
  function validasiJoBaru(input, state, hariIni) {
    const noJo = teks(input.noJo).toUpperCase();
    const langkah = Array.isArray(input.langkah) ? input.langkah : [];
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
      langkah: validasiLangkah(state, langkah),
    };
    const errors = Object.fromEntries(Object.entries(cek).filter(([, pesan]) => Boolean(pesan)));
    return { ok: Object.keys(errors).length === 0, errors };
  }

  const teksPendek = (v) => teks(v).slice(0, BATAS_TEKS_DOKUMEN);

  /** Salinan bersih data tambahan dari PDF JO (hanya kolom yang dikenal, panjang dibatasi). */
  function ringkasDokumen(dokumen) {
    if (!dokumen || typeof dokumen !== 'object') return null;
    const material = Array.isArray(dokumen.material) ? dokumen.material.slice(0, BATAS_MATERIAL_DOKUMEN) : [];
    return {
      namaFile: teksPendek(dokumen.namaFile),
      noPo: teksPendek(dokumen.noPo),
      kodeItem: teksPendek(dokumen.kodeItem),
      ukuran: teksPendek(dokumen.ukuran),
      spec: teksPendek(dokumen.spec),
      catatan: teksPendek(dokumen.catatan),
      tglJo: isTanggalKeyValid(dokumen.tglJo) ? dokumen.tglJo : null,
      material: material.map((m) => ({
        kode: teksPendek(m && m.kode),
        nama: teksPendek(m && m.nama),
        jumlah: m && Number.isFinite(m.jumlah) ? m.jumlah : null,
        satuan: teksPendek(m && m.satuan),
      })),
    };
  }

  function tambahJo(state, input, now) {
    const { ok, errors } = validasiJoBaru(input, state, tanggalKey(now));
    if (!ok) {
      const galat = new Error(Object.values(errors)[0]);
      galat.errors = errors;
      throw galat;
    }
    const kesiapan = input.kesiapan || {};
    const jo = {
      noJo: teks(input.noJo).toUpperCase(),
      noSo: teks(input.noSo),
      customer: teks(input.customer),
      item: teks(input.item),
      qty: input.qty,
      tglKirim: input.tglKirim,
      pentingSales: Boolean(input.pentingSales),
      pentingTL: null,
      kesiapan: { material: kesiapan.material === true, plat: kesiapan.plat === true, sampel: kesiapan.sampel === true },
      langkah: input.langkah.map((l) => langkahBaru(l.proses, l.mesinId)),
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
    if (!(kunci in KESIAPAN_LABEL)) throw new Error(`Kesiapan tidak dikenal: ${kunci}`);
    const jo = cariJo(state, noJo);
    if (jo.langkah.some((l) => l.status !== 'menunggu')) {
      throw new Error(`${noJo} sudah mulai diproses; kesiapan tidak bisa diubah lagi.`);
    }
    return { ...state, jo: gantiJo(state, { ...jo, kesiapan: { ...jo.kesiapan, [kunci]: Boolean(nilai) } }) };
  }

  function aturPentingTL(state, noJo, penting) {
    const jo = cariJo(state, noJo);
    return { ...state, jo: gantiJo(state, { ...jo, pentingTL: Boolean(penting) }) };
  }

  /**
   * State dengan urutan mesin tersimpan untuk hari ini. JO yang sudah P1 saat itu dicatat,
   * supaya JO yang baru naik jadi P1 belakangan tetap boleh menyela.
   */
  function denganUrutan(state, mesinId, urutan, hariIni, ditetapkan = null) {
    const p1 = urutan.filter((no) => {
      const jo = state.jo.find((j) => j.noJo === no);
      return Boolean(jo) && hitungPrioritas(jo, hariIni) === 'P1';
    });
    return {
      ...state,
      antrean: { ...state.antrean, [mesinId]: { tanggal: hariIni, urutan: [...urutan], p1, ditetapkan } },
    };
  }

  function ubahUrutan(state, { mesinId, urutan, alasan, oleh }, now) {
    const alasanBersih = teks(alasan);
    if (alasanBersih.length < MIN_PANJANG_ALASAN) {
      throw new Error(`Alasan ubah urutan wajib diisi (minimal ${MIN_PANJANG_ALASAN} huruf).`);
    }
    const hariIni = tanggalKey(now);
    const sebelum = susunAntrean(state, mesinId, hariIni).map((j) => j.noJo);
    if ([...sebelum].sort().join() !== [...urutan].sort().join()) {
      throw new Error('Isi antrean sudah berubah. Buka ulang antrean lalu coba lagi.');
    }
    if (sebelum.join() === urutan.join()) throw new Error('Urutan belum diubah.');

    const lama = state.antrean[mesinId];
    const ditetapkan = lama && lama.tanggal === hariIni ? lama.ditetapkan : null;
    return {
      ...denganUrutan(state, mesinId, urutan, hariIni, ditetapkan),
      logUrutan: [
        ...state.logUrutan,
        { at: now.toISOString(), mesinId, oleh, alasan: alasanBersih, sebelum, sesudah: [...urutan] },
      ].slice(-BATAS_RIWAYAT),
    };
  }

  function tetapkanJadwal(state, { mesinId, oleh }, now) {
    const hariIni = tanggalKey(now);
    const urutan = susunAntrean(state, mesinId, hariIni).map((j) => j.noJo);
    return denganUrutan(state, mesinId, urutan, hariIni, { oleh, at: now.toISOString() });
  }

  // ---------------------------------------------------------------- ringkas

  function ringkasanPapan(state, now) {
    const hariIni = tanggalKey(now);
    const aktif = state.jo.filter((j) => !j.terkirimAt);
    const berisiko = new Set(
      state.mesin.flatMap((m) =>
        estimasiAntrean(state, m.id, now)
          .filter((e) => e.berisiko && !isTelat(e.jo, hariIni))
          .map((e) => e.jo.noJo),
      ),
    );
    return {
      aktif: aktif.length,
      p1: aktif.filter((j) => hitungPrioritas(j, hariIni) === 'P1').length,
      telat: aktif.filter((j) => isTelat(j, hariIni)).length,
      berhenti: aktif.filter((j) => {
        const l = langkahAktif(j);
        return l !== null && l.status === 'berhenti';
      }).length,
      berisiko,
    };
  }

  return {
    AMBANG_MENDESAK_HARI,
    JAM_KERJA_PER_HARI,
    MIN_PANJANG_ALASAN,
    BATAS_TEKS_DOKUMEN,
    BATAS_MATERIAL_DOKUMEN,
    STASIUN_GUDANG,
    KESIAPAN_LABEL,
    AKSI_LABEL,
    tanggalKey,
    selisihHari,
    tambahHari,
    isTanggalKeyValid,
    sisaHari,
    isPenting,
    isMendesak,
    hitungPrioritas,
    isTelat,
    isSiap,
    kurangKesiapan,
    indeksLangkahAktif,
    ringkasAlur,
    langkahAktif,
    statusJo,
    cariMesin,
    namaMesin,
    kolomPapan,
    qtyMasuk,
    durasiJalanMs,
    langkahBaru,
    joDiMesin,
    kandidatAntrean,
    urutkanOtomatis,
    susunAntrean,
    infoAntrean,
    estimasiAntrean,
    cekScan,
    terapkanAksi,
    validasiJoBaru,
    tambahJo,
    nomorJoBerikutnya,
    aturKesiapan,
    aturPentingTL,
    denganUrutan,
    ubahUrutan,
    tetapkanJadwal,
    ringkasanPapan,
  };
});
