/*
 * Layar 2: Scan TL area. Dibuka langsung oleh QR (#/j/<kode>) atau lewat ketik No. JO.
 * Nama dan area diambil dari akun yang masuk, bukan dipilih tiap kali scan.
 * TL hanya melihat aksi yang sah untuk JO itu di areanya: TERIMA, pilih mesin, atau SERAH.
 */
(function (root) {
  'use strict';

  const { h } = root.UI;
  const UI = root.UI;
  const D = root.Domain;
  const { AKUN_DEMO } = root.DataContoh;
  const Layar = (root.Layar = root.Layar || {});

  const KUNCI_PERANGKAT = 'papan-perangkat';
  const FORM_KOSONG = { mode: null, idx: null, mesinIds: null, qtyBaik: '', qtyReject: '' };

  /** Area terakhir (dan akun demo) diingat di HP ini, karena setiap scan kamera membuka halaman baru. */
  function bacaPerangkat() {
    try {
      const p = JSON.parse(root.localStorage.getItem(KUNCI_PERANGKAT) || '{}') || {};
      return { area: String(p.area || ''), oleh: String(p.oleh || '') };
    } catch {
      return { area: '', oleh: '' };
    }
  }

  function simpanPerangkat(perangkat) {
    try {
      root.localStorage.setItem(KUNCI_PERANGKAT, JSON.stringify(perangkat));
    } catch {
      UI.toast('Akun dan area tidak bisa disimpan di browser ini.', 'galat');
    }
  }

  function bidangPilih(label, id, opsi, nilai, onUbah) {
    return h(
      'div',
      { class: 'bidang' },
      h('label', { for: id }, label),
      h(
        'select',
        { id, onchange: (e) => onUbah(e.target.value) },
        opsi.map(([v, t]) => h('option', { value: v, selected: v === nilai }, t)),
      ),
    );
  }

  function bidangAngka(label, id, nilai, onUbah) {
    return h(
      'div',
      { class: 'bidang' },
      h('label', { for: id }, label),
      h('input', { id, inputmode: 'numeric', autocomplete: 'off', value: nilai, oninput: (e) => onUbah(e.target.value) }),
    );
  }

  function pesanSetelahSerah(state, noJo) {
    const jo = state.jo.find((j) => j.noJo === noJo);
    const l = jo && D.langkahAktif(jo);
    return l
      ? `${noJo} sudah di-SERAH. Barang boleh pindah ke ${D.lokasiLangkah(l)}.`
      : `${noJo} sudah dikirim. Semua proses selesai.`;
  }

  function kartuJo(jo, idx, hariIni) {
    const l = idx >= 0 ? jo.langkah[idx] : null;
    return h(
      'div',
      { class: 'kartu-jo-scan' },
      h('div', { class: 'scan-jo-no' }, jo.noJo, UI.badgePrioritas(D.hitungPrioritas(jo, hariIni))),
      h('div', null, `${jo.item} · ${jo.customer}`),
      h('div', { class: 'scan-jo-detail' }, `${UI.formatAngka(jo.qty)} pcs · kirim ${UI.formatTanggalPendek(jo.tglKirim)}`),
      UI.alurJo(jo),
      l ? h('div', { class: 'scan-posisi' }, `Langkah ${idx + 1} dari ${jo.langkah.length}: ${l.proses} · ${D.STATUS_LABEL[l.status]}`) : null,
    );
  }

  /** Mode demo tidak punya login; akun dipilih sekali, lalu diingat seperti sesudah login. */
  function gambarPilihAkun(wadah, onPilih) {
    wadah.replaceChildren(
      h(
        'section',
        { class: 'panel panel-masuk' },
        h('header', { class: 'panel-kepala' }, h('h1', null, 'Masuk sebagai')),
        h(
          'div',
          { class: 'panel-badan' },
          h('p', { class: 'catatan' }, 'Mode demo: pilih akun sekali saja. Di versi sungguhan, bagian ini diganti login NIK + PIN.'),
          h(
            'div',
            { class: 'tombol-tumpuk' },
            AKUN_DEMO.map((a) => h('button', { type: 'button', class: 'tombol tombol-sekunder', onclick: () => onPilih(a.nama) }, a.nama)),
          ),
        ),
      ),
    );
  }

  function mount(wadah, app, kodeAwal = '') {
    let lepas = null;
    const pakaiAkun = (oleh, kode) => {
      simpanPerangkat({ area: '', oleh });
      mulai(oleh, kode);
    };
    function mulai(namaDemo, kode) {
      if (lepas) lepas();
      lepas = null;
      const pengguna = app.pengguna() || AKUN_DEMO.find((a) => a.nama === namaDemo);
      if (pengguna) lepas = mountScan(wadah, app, pengguna, kode, (kodeKini) => pakaiAkun('', kodeKini));
      else gambarPilihAkun(wadah, (nama) => pakaiAkun(nama, kode));
    }
    mulai(bacaPerangkat().oleh, kodeAwal);
    return () => lepas && lepas();
  }

  function mountScan(wadah, app, pengguna, kodeAwal, gantiAkun) {
    const daftarArea = Object.keys(D.AREA).filter((a) => D.bolehScan(pengguna, a));
    const areaTersimpan = bacaPerangkat().area;
    let area = daftarArea.includes(areaTersimpan) ? areaTersimpan : daftarArea[0] || '';
    let ketikTerbuka = false;

    let ketikan = '';
    let kode = '';
    let form = FORM_KOSONG;
    let info = null;
    let sibuk = false;
    let dilepas = false;

    function scan(masukan) {
      kode = D.kodeDariScan(masukan);
      area = D.areaUntukScan(app.state(), kode, daftarArea, area);
      ketikan = kode;
      form = FORM_KOSONG;
      info = null;
      gambar();
      catatBilaDitolak();
    }

    /** Scan yang ditolak tetap dicatat server beserta alasannya, walau TL tidak menekan apa pun. */
    function catatBilaDitolak() {
      if (!kode || !area || D.cekScan(app.state(), area, kode).ok) return;
      app.catatScanDitolak({ kode, area, oleh: pengguna.nama });
    }

    function aturArea(baru) {
      area = baru;
      simpanPerangkat({ area, oleh: pengguna.nama });
      form = FORM_KOSONG;
      info = null;
      gambar();
      catatBilaDitolak();
    }

    async function jalankan(aksi, jo, idx, tambahan = {}) {
      if (sibuk) return;
      const kodeDikirim = kode;
      sibuk = true;
      gambar();
      const ok = await app.aksi(
        'scan',
        { kode, area, oleh: pengguna.nama, aksi, urut: idx + 1, ...tambahan },
        `${jo.noJo}: ${D.AKSI_LABEL[aksi]} tercatat.`,
      );
      sibuk = false;
      if (dilepas) return; // TL sudah pindah layar; jangan menimpa layar itu
      if (ok) form = FORM_KOSONG;
      if (ok && aksi === 'serah' && kode === kodeDikirim) {
        info = pesanSetelahSerah(app.state(), jo.noJo);
        kode = '';
        ketikan = '';
        // Lepas kode dari alamat, supaya QR yang sama bisa dibuka lagi di tab ini.
        root.history.replaceState(null, '', '#/scan');
      }
      gambar();
    }

    const tombol = (label, kelas, onclick, atribut = {}) =>
      h('button', { type: 'button', class: `tombol ${kelas}`, disabled: sibuk, onclick, ...atribut }, label);

    function pilihMesin(state, jo, idx) {
      const l = jo.langkah[idx];
      const pilihan = form.mesinIds || l.mesinIds;
      const ganti = (id) => {
        form = { ...form, idx, mesinIds: pilihan.includes(id) ? pilihan.filter((x) => x !== id) : [...pilihan, id] };
        gambar();
      };
      return h(
        'div',
        null,
        h('h2', { class: 'judul-form' }, `Dikerjakan di mesin mana? Boleh lebih dari satu.`),
        h(
          'div',
          { class: 'alasan-grid', role: 'group', 'aria-label': 'Pilih mesin' },
          D.mesinUntuk(state, l.proses).map((m) => {
            const dipilih = pilihan.includes(m.id);
            return tombol(`${dipilih ? '✓ ' : ''}${m.nama}`, dipilih ? '' : 'tombol-sekunder', () => ganti(m.id), {
              'aria-pressed': String(dipilih),
              id: `mesin-${m.id}`,
            });
          }),
        ),
        h(
          'div',
          { class: 'tombol-tumpuk' },
          tombol('SIMPAN MESIN', 'tombol-besar', () => jalankan('mesin', jo, idx, { mesinIds: pilihan }), { disabled: sibuk || !pilihan.length }),
          l.mesinIds.length ? tombol('Batal', 'tombol-sekunder', () => ubahMode(null)) : null,
        ),
      );
    }

    function ubahMode(mode, idx = null) {
      form = { ...FORM_KOSONG, mode, idx };
      gambar();
      const qty = document.getElementById('qty-baik');
      if (qty) qty.focus();
    }

    /** Plat tidak dihitung pcs, tetapi tetap dikonfirmasi supaya ketukan ganda pada TERIMA tidak langsung SERAH. */
    function konfirmasiPlat(jo, idx) {
      return h(
        'div',
        null,
        h('h2', { class: 'judul-form' }, 'Plat/film sudah jadi dan siap dipakai Cetak?'),
        h(
          'div',
          { class: 'tombol-tumpuk' },
          tombol('KONFIRMASI SERAH', 'tombol-besar tombol-selesai', () => jalankan('serah', jo, idx)),
          tombol('Batal', 'tombol-sekunder', () => ubahMode(null)),
        ),
      );
    }

    function formSerah(jo, idx) {
      return h(
        'form',
        {
          onsubmit: (e) => {
            e.preventDefault();
            jalankan('serah', jo, idx, { qtyBaik: UI.parseAngka(form.qtyBaik), qtyReject: UI.parseAngka(form.qtyReject || '0') });
          },
        },
        h('h2', { class: 'judul-form' }, 'Hasil yang diserahkan'),
        h('p', { class: 'catatan-qty' }, `Diterima ${UI.formatAngka(D.qtyMasuk(jo, idx))} pcs.`),
        h(
          'div',
          { class: 'form-selesai' },
          bidangAngka('Hasil baik (pcs)', 'qty-baik', form.qtyBaik, (v) => {
            form = { ...form, qtyBaik: v };
          }),
          bidangAngka('Reject (pcs)', 'qty-reject', form.qtyReject, (v) => {
            form = { ...form, qtyReject: v };
          }),
        ),
        h(
          'div',
          { class: 'tombol-tumpuk' },
          h('button', { type: 'submit', class: 'tombol tombol-besar tombol-selesai', disabled: sibuk }, 'KONFIRMASI SERAH'),
          tombol('Batal', 'tombol-sekunder', () => ubahMode(null)),
        ),
      );
    }

    function aksiJo(state, cek) {
      const { jo, idx } = cek;
      const l = jo.langkah[idx];
      if (cek.aksi.includes('terima')) {
        return h('div', { class: 'tombol-tumpuk' }, tombol('TERIMA', 'tombol-besar tombol-mulai', () => jalankan('terima', jo, idx)));
      }
      if (form.mode === 'serah') return l.tahap === 'plat' ? konfirmasiPlat(jo, idx) : formSerah(jo, idx);
      const mesin = D.mesinUntuk(state, l.proses);
      if (form.mode === 'mesin' || (mesin.length && !l.mesinIds.length)) return pilihMesin(state, jo, idx);
      return h(
        'div',
        { class: 'tombol-tumpuk' },
        l.mesinIds.length
          ? h(
              'p',
              { class: 'scan-mesin' },
              `Mesin: ${l.mesinIds.map((id) => D.namaMesin(state, id)).join(', ')}`,
              mesin.length > 1 ? tombol('Ganti', 'tombol-sekunder', () => ubahMode('mesin', idx)) : null,
            )
          : null,
        tombol('SERAH ke proses berikut', 'tombol-besar tombol-selesai', () => ubahMode('serah', idx)),
      );
    }

    /** Isian untuk langkah yang sudah lewat (mis. di-SERAH dari HP lain) tidak boleh dipakai ke langkah berikutnya. */
    const isFormBasi = (cek) => form.idx !== null && (!cek.ok || form.idx !== cek.idx);

    function hasilScan(state, hariIni) {
      if (!area) return h('div', { class: 'pesan pesan-galat', role: 'alert' }, 'Akun ini belum punya area. Hubungi Admin PPIC.');
      const cek = D.cekScan(state, area, kode);
      if (isFormBasi(cek)) form = FORM_KOSONG;
      return [
        cek.jo ? kartuJo(cek.jo, cek.idx, hariIni) : null,
        cek.ok ? null : h('div', { class: 'pesan pesan-galat', role: 'alert' }, cek.pesan),
        cek.ok ? aksiJo(state, cek) : null,
      ];
    }

    function bukaKetik() {
      ketikTerbuka = true;
      gambar();
      document.getElementById('input-scan').focus();
    }

    /** Jalan cadangan; cara utama adalah membuka QR dengan kamera HP. */
    function formCari() {
      if (!ketikTerbuka) return h('button', { type: 'button', class: 'tombol tombol-sekunder lebar', id: 'buka-ketik', onclick: bukaKetik }, 'QR rusak? Ketik No. JO');
      return h(
        'form',
        {
          class: 'scan-cari',
          onsubmit: (e) => {
            e.preventDefault();
            scan(ketikan);
          },
        },
        h('input', {
          class: 'input',
          id: 'input-scan',
          value: ketikan,
          placeholder: 'No. JO atau kode QR',
          'aria-label': 'No. JO atau kode QR',
          autocomplete: 'off',
          oninput: (e) => {
            ketikan = e.target.value;
          },
        }),
        h('button', { type: 'submit', class: 'tombol' }, 'CARI'),
      );
    }

    /** Identitas dari akun. Pilihan area hanya muncul untuk akun yang memegang lebih dari satu area. */
    function identitas() {
      return h(
        'div',
        { class: 'scan-pilihan' },
        h(
          'div',
          { class: 'bidang' },
          h('span', { class: 'label' }, 'Masuk sebagai'),
          h('strong', { class: 'operator-masuk' }, pengguna.nama),
          app.pengguna() ? null : h('button', { type: 'button', class: 'tombol tombol-sekunder', id: 'ganti-akun', disabled: sibuk, onclick: () => gantiAkun(kode) }, 'Ganti akun'),
        ),
        daftarArea.length > 1 ? bidangPilih('Area (otomatis saat scan)', 'pilih-area', daftarArea.map((a) => [a, D.AREA[a]]), area, aturArea) : null,
      );
    }

    function panelScan(state, hariIni) {
      return h(
        'section',
        { class: 'panel' },
        h('header', { class: 'panel-kepala' }, h('h1', null, 'Scan JO'), h('span', { class: 'panel-kanan jam' }, D.AREA[area] || '')),
        h(
          'div',
          { class: 'panel-badan' },
          identitas(),
          info ? h('div', { class: 'pesan pesan-ok', role: 'status' }, info) : null,
          kode ? hasilScan(state, hariIni) : h('p', { class: 'catatan' }, 'Arahkan kamera HP ke QR di kertas JO, lalu buka tautannya. JO langsung terbuka di sini.'),
          formCari(),
          h('div', { class: 'aturan' }, h('strong', null, 'ATURAN UTAMA'), 'Belum di-scan SERAH, barang tidak boleh pindah.'),
        ),
      );
    }

    /** Di mode demo, mengetuk JO = simulasi scan QR. Dengan data sungguhan harus scan barangnya. */
    function itemArea(jo, hariIni) {
      const demo = app.mode === 'demo';
      return h(
        'li',
        null,
        h(
          'button',
          { type: 'button', class: 'item-antrean', onclick: () => (demo ? scan(jo.kodeQr) : Layar.bukaDetailJo(jo.noJo, app)) },
          h(
            'span',
            { class: 'item-teks' },
            h('span', { class: 'item-judul' }, jo.noJo, UI.badgePrioritas(D.hitungPrioritas(jo, hariIni))),
            h('span', { class: 'item-sub' }, `${D.langkahAktif(jo).proses} · ${jo.item} · ${UI.formatAngka(D.qtyMasuk(jo, D.indeksLangkahAktif(jo)))} pcs`),
          ),
          h('span', { class: 'item-sub' }, UI.formatDurasi(app.now().getTime() - Date.parse(D.sejakKapan(jo)))),
        ),
      );
    }

    function panelArea(state, hariIni) {
      if (!area) return null;
      const { menunggu, dikerjakan } = D.daftarArea(state, area, hariIni);
      const bagian = (judul, daftar, kosong) => [
        h('h3', { class: 'judul-daftar' }, `${judul} (${daftar.length})`),
        daftar.length ? h('ul', { class: 'daftar-antrean' }, daftar.map((jo) => itemArea(jo, hariIni))) : h('p', { class: 'catatan' }, kosong),
      ];
      return h(
        'section',
        { class: 'panel' },
        h('header', { class: 'panel-kepala' }, h('h2', null, `JO di ${D.AREA[area]}`)),
        h(
          'div',
          { class: 'panel-badan' },
          app.mode === 'demo' ? h('p', { class: 'catatan' }, 'Mode demo: ketuk JO untuk mensimulasikan scan QR.') : null,
          bagian('Menunggu diterima', menunggu, 'Tidak ada JO yang menunggu.'),
          bagian('Sedang dikerjakan', dikerjakan, 'Tidak ada JO yang sedang dikerjakan.'),
        ),
      );
    }

    function gambar() {
      const state = app.state();
      const hariIni = app.hariIni();
      const isi = [panelScan(state, hariIni), panelArea(state, hariIni)].filter(Boolean);
      wadah.replaceChildren(h('div', { class: 'scan-tata' }, isi));
    }

    /** Gambar ulang karena perubahan dari perangkat lain tanpa mengganggu isian yang sedang diketik. */
    function gambarUlangJagaFokus() {
      if (sibuk) return;
      if (form.idx !== null && !isFormBasi(D.cekScan(app.state(), area, kode))) return;
      const aktif = document.activeElement;
      const id = aktif && wadah.contains(aktif) ? aktif.id : '';
      const kursor = id === 'input-scan' ? [aktif.selectionStart, aktif.selectionEnd] : null;
      gambar();
      const baru = id ? document.getElementById(id) : null;
      if (!baru) return;
      baru.focus();
      if (kursor) baru.setSelectionRange(kursor[0], kursor[1]);
    }

    if (kodeAwal) scan(kodeAwal);
    else gambar();
    const lepas = app.langganan(gambarUlangJagaFokus);
    return () => {
      dilepas = true;
      lepas();
    };
  }

  Layar.scan = { judul: 'Scan TL Area', mount };
})(window);
