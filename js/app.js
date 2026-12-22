/* Rangkaian aplikasi: router hash, konteks bersama layar, login (mode Supabase), tombol Asumsi & Reset. */
(function (root) {
  'use strict';

  const { UI, Domain: D } = root;
  const { h } = UI;
  const Layar = root.Layar || {};
  const LAYAR_AWAL = 'papan';

  const POLA_ALAMAT_QR = /^#\/j\/([A-Za-z0-9]+)\/?$/;

  const ASUMSI = [
    'Nama dan area diambil dari akun yang masuk, jadi TL tidak memilihnya setiap scan. Login cukup sekali di tiap HP.',
    'QR hanya berisi alamat aplikasi + kode acak. Dicetak sekali, dipakai di semua area. Kalau QR rusak, TL mengetik No. JO.',
    'Tiap proses di-scan dua kali oleh TL area: TERIMA saat barang masuk, SERAH saat barang selesai. Dua proses di Finishing berarti dua pasang scan.',
    'SERAH harus penuh: satu JO tidak bisa diserahkan sebagian.',
    `Qty baik + reject tidak boleh melebihi qty yang diterima dari proses sebelumnya + ${D.TOLERANSI_QTY_PERSEN}%.`,
    'Material dan master sampel harus siap sebelum TERIMA pertama. Plat/film baru dicek saat masuk Cetak, dan otomatis siap setelah area Plat melakukan SERAH.',
    'Mesin dipilih TL setelah TERIMA (boleh lebih dari satu). Kalau prosesnya hanya punya satu mesin, terisi otomatis.',
    'Scan yang sama dalam 60 detik dihitung satu kali. Scan yang ditolak tetap tercatat beserta alasannya.',
    'Gudang selalu menjadi langkah terakhir. SERAH di Gudang berarti JO sudah dikirim.',
    `Prioritas: P1 penting + mendesak, P2 penting, P3 mendesak, P4 tidak keduanya. Mendesak = kirim ${D.AMBANG_MENDESAK_HARI} hari lagi atau kurang. Penting = pengajuan Sales, sampai PPIC memutuskan lain.`,
    'PDF JO: rute dibaca dari Spec Finishing. Area Plat ditambahkan di awal bila ada Flexo atau Screen. PACK dianggap bagian dari Gudang.',
    'JO dengan beberapa ukuran tetap satu QR: semua ukuran berjalan bersama dan qty dijumlahkan. Kalau Qty Produksi kosong, dipakai Qty SO. Kalau tanggal kirim tidak ada, dipakai Tanggal selesai produksi.',
    'Belum ada (Tahap 2): BERHENTI/LANJUT, Lapor masalah, KOREKSI, pembatalan JO, urutan antrean mesin, laporan.',
    'Mode demo menyimpan data di browser ini saja. Scan dari HP lain baru terhubung setelah Supabase dipasang.',
  ];

  let lepasLayar = null;
  let galatMuat = null;
  let sedangMuatAwal = false;
  const { sumber, pesan: pesanSumber } = root.Sumber.buatSumber();
  const LABEL_PERAN = { tl_area: 'TL area', admin_ppic: 'Admin PPIC', ppic: 'PPIC', master: 'Master Account', lihat: 'Lihat saja' };

  const app = {
    mode: sumber.mode,
    state: () => sumber.get(),
    now: () => new Date(),
    hariIni: () => D.tanggalKey(new Date()),
    langganan: (fn) => sumber.langganan(fn),
    /** Pengguna yang masuk (mode Supabase), atau null di mode demo. */
    pengguna: () => sumber.pengguna(),
    /**
     * Jalankan aksi (buatJo, aturKesiapan, aturPenting, scan). Galat dan penolakan ditampilkan sebagai toast.
     * @returns {Promise<boolean>} true bila berhasil
     */
    async aksi(nama, argumen, pesanSukses) {
      try {
        const hasil = await sumber.aksi(nama, argumen);
        if (!hasil.ok) throw new Error(hasil.pesan);
        if (hasil.duplikat) UI.toast('Scan ini sudah tercatat, tidak dihitung dua kali.');
        else if (pesanSukses) UI.toast(pesanSukses);
        return true;
      } catch (err) {
        UI.toast(err instanceof Error ? err.message : 'Terjadi galat yang tidak dikenal.', 'galat');
        return false;
      }
    },
    /** Alasan penolakan sudah tampil di layar Scan; di sini hanya dicatat. */
    async catatScanDitolak({ kode, area, oleh }) {
      try {
        await sumber.aksi('scan', { kode, area, oleh, aksi: 'cek' });
      } catch (err) {
        UI.toast(`Penolakan scan gagal dicatat: ${err.message}`, 'galat');
      }
    },
    /** Layar digambar ulang oleh langganan di init() begitu data termuat. */
    masuk: (nik, pin) => sumber.masuk(nik, pin),
  };

  const HAK_LAYAR = { scan: 'scan', input: 'inputJo' };
  const bolehBuka = (nama) => !HAK_LAYAR[nama] || D.boleh(sumber.pengguna(), HAK_LAYAR[nama]);

  /** @returns {{ nama: string, kode: string }} layar tujuan; kode terisi bila dibuka dari QR */
  function tujuanDariHash() {
    const qr = POLA_ALAMAT_QR.exec(root.location.hash);
    const nama = qr ? 'scan' : root.location.hash.replace(/^#\//, '');
    const kode = qr ? qr[1].toUpperCase() : '';
    const sah = nama !== 'masuk' && Object.hasOwn(Layar, nama) && Layar[nama] && typeof Layar[nama].mount === 'function';
    return { nama: sah && bolehBuka(nama) ? nama : LAYAR_AWAL, kode };
  }

  /** Yang tidak punya hak scan tetap bisa memindai QR untuk melihat posisi JO. */
  function bukaDetailDariQr(kode) {
    const jo = D.cariJoDariScan(sumber.get(), kode);
    if (jo) Layar.bukaDetailJo(jo.noJo, app);
    else UI.toast(`JO dengan kode ${kode} tidak ditemukan.`, 'galat');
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
    document.querySelectorAll('[data-layar]').forEach((a) => {
      a.hidden = !bolehBuka(a.dataset.layar);
    });
  }

  /** Data gagal dimuat (mis. Wi-Fi putus saat QR dibuka): jangan tampil seolah JO tidak ada. */
  function tampilkanGagalMuat(wadah) {
    const tombol = h('button', { type: 'button', class: 'tombol lebar' }, 'COBA LAGI');
    tombol.addEventListener('click', () => {
      tombol.disabled = true;
      muatAwal();
    });
    wadah.replaceChildren(
      h(
        'section',
        { class: 'panel panel-masuk' },
        h('header', { class: 'panel-kepala' }, h('h1', null, 'Data belum termuat')),
        h('div', { class: 'panel-badan' }, h('p', { class: 'pesan pesan-galat', role: 'alert' }, galatMuat), tombol),
      ),
    );
  }

  function tampilkan() {
    if (galatMuat) {
      if (lepasLayar) lepasLayar();
      lepasLayar = null;
      tampilkanGagalMuat(document.getElementById('layar'));
      return;
    }
    const tujuan = tujuanDariHash();
    const nama = perluMasuk() ? 'masuk' : tujuan.nama;
    if (lepasLayar) lepasLayar();
    const wadah = document.getElementById('layar');
    wadah.replaceChildren();
    lepasLayar = Layar[nama].mount(wadah, app, tujuan.kode) || null;
    document.querySelectorAll('[data-layar]').forEach((a) => {
      if (a.dataset.layar === nama) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    document.title = `${Layar[nama].judul} · Tracking JO`;
    if (tujuan.kode && nama === LAYAR_AWAL) bukaDetailDariQr(tujuan.kode);
  }

  function bukaAsumsi() {
    UI.bukaDialog({
      judul: 'Aturan & asumsi',
      isi: [
        h('p', { class: 'catatan' }, 'Aturan yang dipakai versi ini. Semuanya masih bisa diubah.'),
        h('ol', { class: 'daftar-asumsi' }, ASUMSI.map((a) => h('li', null, a))),
      ],
    });
  }

  function konfirmasiReset() {
    UI.bukaDialog({
      judul: 'Reset data contoh?',
      isi: h('p', null, 'Semua JO dan scan di browser ini diganti data contoh awal.'),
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

  async function muatAwal() {
    if (sedangMuatAwal) return;
    sedangMuatAwal = true;
    try {
      const pesan = await sumber.init();
      galatMuat = null;
      if (pesan) UI.toast(pesan, 'galat');
    } catch (err) {
      galatMuat = err.message;
    }
    sedangMuatAwal = false;
    perbaruiKepala();
    tampilkan();
  }

  async function init() {
    sumber.saatGalat((pesan) => UI.toast(pesan, 'galat'));
    if (pesanSumber) UI.toast(pesanSumber, 'galat');
    document.getElementById('tombol-asumsi').addEventListener('click', bukaAsumsi);
    document.getElementById('tombol-reset').addEventListener('click', konfirmasiReset);
    document.getElementById('tombol-keluar').addEventListener('click', keluar);
    await muatAwal();
    root.addEventListener('online', () => galatMuat && muatAwal());
    // Sesi habis / keluar di tab lain -> kembali ke layar masuk.
    sumber.langganan(() => {
      if (!sedangMuatAwal && perluMasuk() !== document.body.classList.contains('belum-masuk')) {
        perbaruiKepala();
        tampilkan();
      }
    });
    root.addEventListener('hashchange', tampilkan);
  }

  init();
})(window);
