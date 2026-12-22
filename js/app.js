/* Rangkaian aplikasi: router hash, konteks bersama layar, login (mode Supabase), tombol Asumsi & Reset. */
(function (root) {
  'use strict';

  const { UI, Domain: D } = root;
  const { h } = UI;
  const Layar = root.Layar || {};
  const LAYAR_AWAL = 'papan';

  const ASUMSI = [
    `Mendesak = tanggal kirim ${D.AMBANG_MENDESAK_HARI} hari lagi atau kurang (termasuk yang sudah lewat). Prioritas dihitung ulang otomatis setiap hari.`,
    'Penting = pengajuan Sales, sampai TL PPIC memutuskan lain di layar Antrean (kolom "Penting").',
    'Prioritas: P1 penting + mendesak, P2 penting saja, P3 mendesak saja, P4 tidak keduanya.',
    'Urutan otomatis: P1 → P4, lalu tanggal kirim terdekat. Urutan manual atau yang ditetapkan hanya berlaku hari itu.',
    `Estimasi selesai = qty masuk ÷ kapasitas mesin (pcs/jam, angka contoh), dengan ${D.JAM_KERJA_PER_HARI} jam kerja per hari. Baris merah = diperkirakan selesai setelah tanggal kirim.`,
    'Setelah jadwal ditetapkan, P1 baru (termasuk JO yang dinaikkan jadi P1 oleh TL) masuk tepat setelah P1 yang sudah ada, tanpa menghentikan JO yang sedang jalan. JO baru lainnya masuk paling belakang.',
    'Mesin untuk tiap proses dipilih Admin PPIC saat input JO.',
    'PDF JO: No. JO = nomor "JO…" di kanan atas, No. SO = nomor besar di kepala (mis. ABC01/0001), nomor setelah nama customer = No. PO, Qty = Qty Produksi, tanggal kirim diambil dari keterangan ("KIRIM 24 DES"). Kata URGENT/PENTING = diajukan penting. Proses PACK diabaikan; mesin = mesin pertama untuk proses itu.',
    'Operator memilih nama di HP (pengganti login NIK/PIN). Scan QR disimulasikan dengan mengetik No. JO atau mengetuk JO di antrean.',
    'Qty masuk ke proses berikutnya = hasil baik proses sebelumnya.',
    'Alur proses wajib diakhiri QC. Gudang hanya menerima JO yang semua prosesnya selesai.',
    'Data disimpan di browser ini saja (localStorage). Buka papan di tab lain, lalu scan di tab ini: papan ikut berubah (simulasi realtime). Belum ada server dan mode offline.',
  ];

  let lepasLayar = null;
  const { sumber, pesan: pesanSumber } = root.Sumber.buatSumber();
  const LABEL_PERAN = { admin_ppic: 'Admin PPIC', tl_ppic: 'TL PPIC', operator: 'Operator', gudang: 'Gudang', sales: 'Sales' };

  const app = {
    mode: sumber.mode,
    state: () => sumber.get(),
    now: () => new Date(),
    hariIni: () => D.tanggalKey(new Date()),
    langganan: (fn) => sumber.langganan(fn),
    /** Pengguna yang masuk (mode Supabase), atau null di mode demo. */
    pengguna: () => sumber.pengguna(),
    /** Nama untuk dicatat sebagai pelaku: pengguna yang masuk, atau cadangan di mode demo. */
    namaPelaku: (cadangan) => (sumber.pengguna() ? sumber.pengguna().nama : cadangan),
    /**
     * Jalankan aksi (buatJo, aturKesiapan, aturPentingTL, scan, ubahUrutan, tetapkanJadwal).
     * Galat ditampilkan sebagai toast.
     * @returns {Promise<boolean>} true bila berhasil
     */
    async aksi(nama, argumen, pesanSukses) {
      try {
        await sumber.aksi(nama, argumen);
        if (pesanSukses) UI.toast(pesanSukses);
        return true;
      } catch (err) {
        UI.toast(err instanceof Error ? err.message : 'Terjadi galat yang tidak dikenal.', 'galat');
        return false;
      }
    },
    async masuk(nik, pin) {
      await sumber.masuk(nik, pin);
      perbaruiKepala();
      tampilkan();
    },
  };

  function namaLayarDariHash() {
    const nama = root.location.hash.replace(/^#\//, '');
    const sah = nama !== 'masuk' && Object.hasOwn(Layar, nama) && Layar[nama] && typeof Layar[nama].mount === 'function';
    return sah ? nama : LAYAR_AWAL;
  }

  const perluMasuk = () => sumber.mode === 'supabase' && !sumber.pengguna();

  function perbaruiKepala() {
    const p = sumber.pengguna();
    const label = document.getElementById('label-mode');
    if (sumber.mode === 'demo') label.textContent = 'Prototipe · data contoh';
    else label.textContent = p ? `${p.nama} · ${LABEL_PERAN[p.peran] || p.peran}` : 'Belum masuk';
    document.getElementById('tombol-reset').hidden = sumber.mode !== 'demo';
    document.getElementById('tombol-keluar').hidden = !p;
    document.body.classList.toggle('belum-masuk', perluMasuk());
  }

  function tampilkan() {
    const nama = perluMasuk() ? 'masuk' : namaLayarDariHash();
    if (lepasLayar) lepasLayar();
    const wadah = document.getElementById('layar');
    wadah.replaceChildren();
    lepasLayar = Layar[nama].mount(wadah, app) || null;
    document.querySelectorAll('[data-layar]').forEach((a) => {
      if (a.dataset.layar === nama) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    document.title = `${Layar[nama].judul} · Prototipe Papan Produksi`;
  }

  function bukaAsumsi() {
    UI.bukaDialog({
      judul: 'Asumsi prototipe (perlu dikonfirmasi)',
      isi: [
        h('p', { class: 'catatan' }, 'Bagian yang belum diputuskan diisi asumsi berikut. Semua bisa diubah.'),
        h('ol', { class: 'daftar-asumsi' }, ASUMSI.map((a) => h('li', null, a))),
      ],
    });
  }

  function konfirmasiReset() {
    UI.bukaDialog({
      judul: 'Reset data contoh?',
      isi: h('p', null, 'Semua JO, scan, dan urutan di browser ini diganti data contoh awal.'),
      aksi: [
        { label: 'Batal', kelas: 'tombol-sekunder', onKlik: (tutup) => tutup() },
        {
          label: 'Reset',
          kelas: 'tombol-bahaya',
          onKlik: (tutup) => {
            sumber.reset();
            tutup();
            tampilkan();
            UI.toast('Data contoh dipulihkan.');
          },
        },
      ],
    });
  }

  async function keluar() {
    try {
      await sumber.keluar();
    } catch (err) {
      UI.toast(err.message, 'galat');
    }
    perbaruiKepala();
    tampilkan();
  }

  async function init() {
    sumber.saatGalat((pesan) => UI.toast(pesan, 'galat'));
    if (pesanSumber) UI.toast(pesanSumber, 'galat');
    document.getElementById('tombol-asumsi').addEventListener('click', bukaAsumsi);
    document.getElementById('tombol-reset').addEventListener('click', konfirmasiReset);
    document.getElementById('tombol-keluar').addEventListener('click', keluar);
    try {
      const pesan = await sumber.init();
      if (pesan) UI.toast(pesan, 'galat');
    } catch (err) {
      UI.toast(`Gagal memuat data: ${err.message}`, 'galat');
    }
    // Sesi habis / keluar di tab lain -> kembali ke layar masuk.
    sumber.langganan(() => {
      if (perluMasuk() !== document.body.classList.contains('belum-masuk')) {
        perbaruiKepala();
        tampilkan();
      }
    });
    root.addEventListener('hashchange', tampilkan);
    perbaruiKepala();
    tampilkan();
  }

  init();
})(window);
