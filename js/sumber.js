/*
 * Sumber data aplikasi. Dua mode dengan antarmuka yang sama:
 *   - demo:     data di browser (localStorage, js/store.js), aturan dijalankan js/domain.js
 *   - supabase: data di database Supabase, perubahan lewat RPC, pembaruan lewat realtime
 * Mode supabase aktif bila js/konfigurasi.js berisi URL dan anon key.
 *
 * Antarmuka: { mode, init(), get(), langganan(fn), pengguna(), aksi(nama, argumen),
 *              masuk(nik, pin), keluar(), reset(), saatGalat(fn) }
 */
(function (root) {
  'use strict';

  const D = root.Domain;
  const Peta = root.PetaSupabase;

  const TABEL_REALTIME = ['jo', 'langkah', 'riwayat_scan', 'antrean_tersimpan'];
  const JEDA_MUAT_ULANG_MS = 300;
  const HARI_RIWAYAT_TERKIRIM = 30;
  const BATAS_RIWAYAT_SCAN = 500;
  const BATAS_LOG_URUTAN = 200;
  const BATAS_JO = 2000;
  const ZONA_PABRIK = 'Asia/Jakarta';
  const JEDA_GALAT_MUAT_MS = 60000;
  const STATE_KOSONG = Object.freeze({ mesin: [], jo: [], antrean: {}, riwayat: [], logUrutan: [] });

  // ------------------------------------------------------------ mode demo

  const AKSI_LOKAL = {
    buatJo: (s, now, data) => D.tambahJo(s, data, now),
    aturKesiapan: (s, now, { noJo, kunci, nilai }) => D.aturKesiapan(s, noJo, kunci, nilai),
    aturPentingTL: (s, now, { noJo, nilai }) => D.aturPentingTL(s, noJo, nilai),
    scan: (s, now, perintah) => D.terapkanAksi(s, perintah, now),
    ubahUrutan: (s, now, perintah) => D.ubahUrutan(s, perintah, now),
    tetapkanJadwal: (s, now, perintah) => D.tetapkanJadwal(s, perintah, now),
  };

  function buatSumberLokal() {
    const Store = root.Store;
    return {
      mode: 'demo',
      init: async () => Store.init(),
      get: () => Store.get(),
      langganan: (fn) => Store.langganan(fn),
      pengguna: () => null,
      async aksi(nama, argumen) {
        if (!Object.hasOwn(AKSI_LOKAL, nama)) throw new Error(`Aksi ${nama} tidak dikenal.`);
        Store.set(AKSI_LOKAL[nama](Store.get(), new Date(), argumen));
      },
      masuk: async () => {},
      keluar: async () => {},
      reset: () => Store.reset(),
      saatGalat: (fn) => Store.saatGalat(fn),
    };
  }

  // ------------------------------------------------------------ mode supabase

  function buatSumberSupabase(konfig) {
    const klien = root.supabase.createClient(konfig.supabaseUrl, konfig.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
    });
    const pendengar = new Set();
    let state = STATE_KOSONG;
    let pengguna = null;
    let kanal = null;
    let timerMuat = null;
    let nomorMuat = 0;
    let galatMuatTerakhir = 0;
    let penanganGalat = () => {};

    const beritahu = () => pendengar.forEach((fn) => fn(state));
    const gagal = (galat) => new Error(Peta.pesanGalat(galat));

    function kosongkanSesi() {
      clearTimeout(timerMuat);
      nomorMuat += 1; // muatan yang masih berjalan diabaikan
      pengguna = null;
      state = STATE_KOSONG;
    }

    async function keluarPaksa(pesan) {
      kosongkanSesi();
      await berhentiLangganan();
      beritahu();
      penanganGalat(pesan);
      await klien.auth.signOut();
    }

    async function muatSemua() {
      const nomor = ++nomorMuat;
      const batasTerkirim = new Date(Date.now() - HARI_RIWAYAT_TERKIRIM * 864e5).toISOString();
      const hasil = await Promise.all([
        klien.from('proses').select('nama,tahap,urut'),
        klien.from('mesin').select('id,nama,proses,kapasitas_per_jam,aktif'),
        klien.from('profil').select('id,nama,peran,aktif'),
        klien
          .from('jo')
          .select('*, langkah(*), jo_material(*)')
          .or(`terkirim_at.is.null,terkirim_at.gte.${batasTerkirim}`)
          .order('dibuat_at', { ascending: false })
          .limit(BATAS_JO),
        klien.from('riwayat_scan').select('*').order('at', { ascending: false }).limit(BATAS_RIWAYAT_SCAN),
        klien.from('antrean_tersimpan').select('*').eq('tanggal', Peta.tanggalDiZona(new Date(), ZONA_PABRIK)),
        klien.from('log_urutan').select('*').order('at', { ascending: false }).limit(BATAS_LOG_URUTAN),
      ]);
      // Muatan yang lebih baru sudah dimulai, atau pengguna sudah keluar: buang hasil ini.
      if (nomor !== nomorMuat || !pengguna) return;
      const galat = hasil.find((h) => h.error);
      if (galat) throw gagal(galat.error);
      const [proses, mesin, profil, jo, riwayat, antrean, logUrutan] = hasil.map((h) => h.data);
      const saya = profil.find((p) => p.id === pengguna.id);
      if (!saya || !saya.aktif) {
        await keluarPaksa('Akun ini dinonaktifkan. Hubungi Admin PPIC.');
        return;
      }
      pengguna = { id: saya.id, nama: saya.nama, peran: saya.peran };
      if (jo.length >= BATAS_JO) penanganGalat(`Hanya ${BATAS_JO} JO terbaru yang ditampilkan.`);
      state = Peta.keState({ proses, mesin, profil, jo, riwayat, antrean, logUrutan });
      beritahu();
    }

    /** Galat muat ulang otomatis cukup diberitahukan sekali per menit (koneksi pabrik bisa naik-turun). */
    function laporGalatMuat(err) {
      const sekarang = Date.now();
      if (sekarang - galatMuatTerakhir < JEDA_GALAT_MUAT_MS) return;
      galatMuatTerakhir = sekarang;
      penanganGalat(`Gagal memuat data terbaru: ${err.message}`);
    }

    function jadwalkanMuat() {
      clearTimeout(timerMuat);
      timerMuat = setTimeout(() => {
        if (pengguna) muatSemua().catch(laporGalatMuat);
      }, JEDA_MUAT_ULANG_MS);
    }

    function berlangganan() {
      if (kanal) return;
      kanal = klien.channel('papan-produksi');
      TABEL_REALTIME.forEach((tabel) =>
        kanal.on('postgres_changes', { event: '*', schema: 'public', table: tabel }, jadwalkanMuat),
      );
      kanal.subscribe((status) => {
        if (status === 'SUBSCRIBED') jadwalkanMuat();
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          penanganGalat('Sambungan realtime terputus. Data dimuat ulang saat tersambung lagi.');
        }
      });
    }

    async function berhentiLangganan() {
      if (!kanal) return;
      const lama = kanal;
      kanal = null;
      await klien.removeChannel(lama);
    }

    async function pakaiSesi(user) {
      const { data, error } = await klien.from('profil').select('id,nama,peran,aktif').eq('id', user.id).maybeSingle();
      if (error || !data || !data.aktif) {
        await klien.auth.signOut();
        throw new Error(error ? Peta.pesanGalat(error) : 'Akun belum terdaftar atau tidak aktif. Hubungi Admin PPIC.');
      }
      pengguna = { id: data.id, nama: data.nama, peran: data.peran };
      await muatSemua();
      berlangganan();
    }

    // Keluar di tab lain atau token gagal diperbarui -> kembali ke layar masuk.
    klien.auth.onAuthStateChange((event) => {
      if (event !== 'SIGNED_OUT' || !pengguna) return;
      kosongkanSesi();
      berhentiLangganan();
      beritahu();
    });

    // Muat ulang saat HP kembali online atau layar dibuka lagi (realtime bisa tertinggal).
    root.addEventListener('online', jadwalkanMuat);
    root.document.addEventListener('visibilitychange', () => {
      if (root.document.visibilityState === 'visible') jadwalkanMuat();
    });

    return {
      mode: 'supabase',
      async init() {
        const { data, error } = await klien.auth.getSession();
        if (error) throw gagal(error);
        if (data.session) await pakaiSesi(data.session.user);
        return null;
      },
      get: () => state,
      langganan(fn) {
        pendengar.add(fn);
        return () => pendengar.delete(fn);
      },
      pengguna: () => pengguna,
      async aksi(nama, argumen) {
        const [fungsi, args] = Peta.aksiKeRpc(nama, argumen);
        const { error } = await klien.rpc(fungsi, args);
        if (error) {
          jadwalkanMuat(); // data di layar mungkin sudah usang (mis. antrean diubah orang lain)
          throw gagal(error);
        }
        try {
          await muatSemua();
        } catch (err) {
          // Perubahan SUDAH tersimpan di server; jangan laporkan sebagai gagal supaya tidak diulang.
          penanganGalat(`Tersimpan, tetapi tampilan belum diperbarui: ${err.message}`);
          jadwalkanMuat();
        }
      },
      async masuk(nik, pin) {
        const email = Peta.emailDariNik(nik, konfig.domainEmailNik);
        const { data, error } = await klien.auth.signInWithPassword({ email, password: String(pin || '') });
        if (error) throw gagal(error);
        await pakaiSesi(data.user);
      },
      async keluar() {
        kosongkanSesi();
        await berhentiLangganan();
        const { error } = await klien.auth.signOut();
        if (error) throw gagal(error);
      },
      reset() {
        throw new Error('Reset data hanya ada di mode demo.');
      },
      saatGalat(fn) {
        penanganGalat = fn;
      },
    };
  }

  /** Konfigurasi dianggap lengkap bila URL https dan anon key terisi. */
  function konfigurasiSupabase() {
    const k = root.KONFIGURASI || {};
    const url = String(k.supabaseUrl || '').trim();
    const kunci = String(k.supabaseAnonKey || '').trim();
    if (!url && !kunci) return null;
    if (!/^https:\/\/[^\s/]+/.test(url) || !kunci) {
      throw new Error('js/konfigurasi.js belum lengkap: isi supabaseUrl (https://…) dan supabaseAnonKey.');
    }
    if (typeof root.supabase === 'undefined' || typeof root.supabase.createClient !== 'function') {
      throw new Error('Library Supabase (js/vendor/supabase.js) tidak termuat.');
    }
    return { supabaseUrl: url, supabaseAnonKey: kunci, domainEmailNik: String(k.domainEmailNik || 'pabrik.local') };
  }

  /** Pilih sumber data sesuai konfigurasi. Konfigurasi salah -> mode demo + pesan galat. */
  function buatSumber() {
    try {
      const konfig = konfigurasiSupabase();
      return { sumber: konfig ? buatSumberSupabase(konfig) : buatSumberLokal(), pesan: null };
    } catch (err) {
      return { sumber: buatSumberLokal(), pesan: `${err.message} Aplikasi berjalan dalam mode demo.` };
    }
  }

  root.Sumber = { buatSumber };
})(window);
