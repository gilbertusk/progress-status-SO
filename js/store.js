/*
 * Penyimpanan prototipe: localStorage di browser ini.
 * Event "storage" membuat tab lain ikut berubah (simulasi realtime: papan di TV, scan di HP).
 */
(function (root) {
  'use strict';

  const KUNCI = 'tracking-jo';
  const pendengar = new Set();
  let state = null;
  let penanganGalat = () => {};

  const valid = (s) =>
    Boolean(s) && s.versi === root.DataContoh.VERSI_DATA && Array.isArray(s.jo) && Array.isArray(s.mesin) && Array.isArray(s.proses);

  const dataBaru = () => root.DataContoh.buatDataContoh(new Date());

  function tulis(s) {
    try {
      root.localStorage.setItem(KUNCI, JSON.stringify(s));
      return true;
    } catch (err) {
      penanganGalat(`Gagal menyimpan di browser: ${err.message}. Perubahan hanya berlaku di tab ini.`);
      return false;
    }
  }

  function muat() {
    try {
      const mentah = root.localStorage.getItem(KUNCI);
      if (!mentah) return { state: dataBaru(), pesan: null };
      const tersimpan = JSON.parse(mentah);
      // Master selalu dari kode, supaya proses atau mesin baru muncul tanpa mereset JO.
      const { PROSES, MESIN } = root.DataContoh;
      if (valid(tersimpan)) return { state: { ...tersimpan, proses: PROSES, mesin: MESIN }, pesan: null };
      return { state: dataBaru(), pesan: 'Format data lama tidak cocok, dipakai data contoh baru.' };
    } catch (err) {
      return { state: dataBaru(), pesan: `Data tersimpan tidak terbaca (${err.message}), dipakai data contoh.` };
    }
  }

  const beritahu = () => pendengar.forEach((fn) => fn(state));

  root.addEventListener('storage', (e) => {
    if (e.key !== KUNCI || !e.newValue) return;
    try {
      const dariTabLain = JSON.parse(e.newValue);
      if (!valid(dariTabLain)) return;
      state = dariTabLain;
      beritahu();
    } catch (err) {
      penanganGalat(`Perubahan dari tab lain tidak terbaca: ${err.message}`);
    }
  });

  root.Store = {
    /** @returns {string|null} pesan untuk pengguna bila data harus diganti */
    init() {
      const hasil = muat();
      state = hasil.state;
      tulis(state);
      return hasil.pesan;
    },
    get: () => state,
    set(berikut) {
      state = berikut;
      const tersimpan = tulis(berikut);
      beritahu();
      return tersimpan;
    },
    reset() {
      return root.Store.set(dataBaru());
    },
    langganan(fn) {
      pendengar.add(fn);
      return () => pendengar.delete(fn);
    },
    saatGalat(fn) {
      penanganGalat = fn;
    },
  };
})(window);
