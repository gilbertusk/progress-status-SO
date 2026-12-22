/* Layar 2: Scan Operator — HP/tablet di tiap area. Tombol hanya muncul bila sah. */
(function (root) {
  'use strict';

  const { h } = root.UI;
  const UI = root.UI;
  const D = root.Domain;
  const { OPERATOR, ALASAN_BERHENTI } = root.DataContoh;
  const Layar = (root.Layar = root.Layar || {});

  const FORM_KOSONG = { mode: null, alasanLain: '', qtyBaik: '', qtyReject: '' };

  /** Pilihan perangkat bertahan saat pindah layar (simulasi HP yang dipasang di satu area). */
  let perangkat = { stasiunId: 'flexo-1', operator: '' };

  const daftarStasiun = (state) => [
    ...state.mesin.map((m) => [m.id, m.nama]),
    [D.STASIUN_GUDANG, 'Gudang & Kirim'],
  ];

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

  function teksStatusLangkah(l, nowMs) {
    if (l.status === 'jalan') return `Jalan ${UI.formatDurasi(D.durasiJalanMs(l, nowMs))} (${l.operator})`;
    if (l.status === 'berhenti') return `Berhenti: ${l.alasanBerhenti}`;
    return 'Menunggu';
  }

  function pesanSetelah(state, aksi, noJo) {
    if (aksi === 'kirim') return `${noJo} tercatat dikirim.`;
    const jo = state.jo.find((j) => j.noJo === noJo);
    const idx = D.indeksLangkahAktif(jo);
    if (idx === -1) return `${noJo} SELESAI semua proses. Barang boleh dibawa ke Gudang.`;
    const l = jo.langkah[idx];
    return `${noJo} SELESAI. Barang boleh pindah ke ${l.proses} (${D.namaMesin(state, l.mesinId)}).`;
  }

  function mount(wadah, app) {
    let ketikan = '';
    let noJo = '';
    let form = FORM_KOSONG;
    let info = null;
    let sibuk = false;
    const now = () => app.now();
    const pengguna = app.pengguna();
    if (pengguna) perangkat = { ...perangkat, operator: pengguna.nama };

    function scan(no) {
      noJo = String(no).trim().toUpperCase();
      ketikan = noJo;
      form = FORM_KOSONG;
      info = null;
      gambar();
    }

    function ubahMode(mode) {
      if (mode && !perangkat.operator) {
        UI.toast('Pilih nama operator dulu.', 'galat');
        return;
      }
      form = { ...FORM_KOSONG, mode };
      gambar();
    }

    async function jalankanAksi(aksi, tambahan = {}) {
      if (sibuk) return;
      const perintah = { stasiunId: perangkat.stasiunId, noJo, operator: perangkat.operator, aksi, ...tambahan };
      const label = `${noJo}: ${D.AKSI_LABEL[aksi]} di ${Layar.namaStasiun(app.state(), perangkat.stasiunId)}.`;
      sibuk = true;
      const ok = await app.aksi('scan', perintah, label);
      sibuk = false;
      if (!ok) return;
      form = FORM_KOSONG;
      if (aksi === 'selesai' || aksi === 'kirim') {
        info = pesanSetelah(app.state(), aksi, noJo);
        noJo = '';
        ketikan = '';
      }
      gambar();
    }

    function tombolAksi(aksi) {
      const peta = {
        mulai: ['▶ MULAI', 'tombol-mulai', () => jalankanAksi('mulai')],
        lanjut: ['▶ LANJUT', 'tombol-lanjut', () => jalankanAksi('lanjut')],
        berhenti: ['❚❚ BERHENTI', 'tombol-berhenti', () => ubahMode('berhenti')],
        selesai: ['■ SELESAI', 'tombol-selesai', () => ubahMode('selesai')],
        kirim: ['KIRIM', 'tombol-kirim', () => jalankanAksi('kirim')],
      };
      const [label, kelas, onclick] = peta[aksi];
      return h('button', { type: 'button', class: `tombol tombol-besar ${kelas}`, onclick }, label);
    }

    function formBerhenti() {
      return h(
        'div',
        null,
        h('h2', { class: 'judul-form' }, 'Pilih alasan BERHENTI'),
        h(
          'div',
          { class: 'alasan-grid' },
          ALASAN_BERHENTI.map((a) =>
            h('button', { type: 'button', class: 'tombol tombol-sekunder', onclick: () => jalankanAksi('berhenti', { alasan: a }) }, a),
          ),
        ),
        h(
          'form',
          {
            class: 'baris-input',
            onsubmit: (e) => {
              e.preventDefault();
              jalankanAksi('berhenti', { alasan: form.alasanLain });
            },
          },
          h('input', {
            class: 'input',
            placeholder: 'Alasan lain…',
            'aria-label': 'Alasan lain',
            value: form.alasanLain,
            oninput: (e) => {
              form = { ...form, alasanLain: e.target.value };
            },
          }),
          h('button', { type: 'submit', class: 'tombol tombol-berhenti' }, 'Simpan'),
        ),
        h('button', { type: 'button', class: 'tombol tombol-sekunder lebar', onclick: () => ubahMode(null) }, 'Batal'),
      );
    }

    function formSelesai(target) {
      const catatan = h('p', { class: 'catatan-qty', 'aria-live': 'polite' });
      const perbarui = () => {
        const baik = UI.parseAngka(form.qtyBaik);
        if (Number.isNaN(baik)) catatan.textContent = `Target: ${UI.formatAngka(target)} pcs.`;
        else if (baik < target) catatan.textContent = `Kurang ${UI.formatAngka(target - baik)} pcs dari target ${UI.formatAngka(target)}.`;
        else catatan.textContent = `Target ${UI.formatAngka(target)} pcs tercapai.`;
      };
      perbarui();
      return h(
        'form',
        {
          onsubmit: (e) => {
            e.preventDefault();
            jalankanAksi('selesai', { qtyBaik: UI.parseAngka(form.qtyBaik), qtyReject: UI.parseAngka(form.qtyReject) });
          },
        },
        h('h2', { class: 'judul-form' }, 'Isi hasil sebelum SELESAI'),
        h(
          'div',
          { class: 'form-selesai' },
          bidangAngka('Hasil baik (pcs)', 'qty-baik', form.qtyBaik, (v) => {
            form = { ...form, qtyBaik: v };
            perbarui();
          }),
          bidangAngka('Reject (pcs)', 'qty-reject', form.qtyReject, (v) => {
            form = { ...form, qtyReject: v };
          }),
        ),
        catatan,
        h(
          'div',
          { class: 'tombol-tumpuk' },
          h('button', { type: 'submit', class: 'tombol tombol-besar tombol-selesai' }, '■ KONFIRMASI SELESAI'),
          h('button', { type: 'button', class: 'tombol tombol-sekunder', onclick: () => ubahMode(null) }, 'Batal'),
        ),
      );
    }

    function kartuJo(state, cek, hariIni) {
      const { jo, idx } = cek;
      const l = idx >= 0 ? jo.langkah[idx] : null;
      const qty = l ? D.qtyMasuk(jo, idx) : jo.qty;
      const posisi = l
        ? `Langkah ${idx + 1}/${jo.langkah.length}: ${l.proses} · ${teksStatusLangkah(l, now().getTime())}`
        : null;
      return h(
        'div',
        { class: 'kartu-jo-scan' },
        h('span', { class: 'ikon-qr', 'aria-hidden': 'true' }),
        h(
          'div',
          null,
          h('div', { class: 'scan-jo-no' }, jo.noJo, UI.badgePrioritas(D.hitungPrioritas(jo, hariIni))),
          h('div', null, `${jo.item} · ${jo.customer}`),
          h('div', { class: 'scan-jo-detail' }, `${UI.formatAngka(qty)} pcs · kirim ${UI.formatTanggalPendek(jo.tglKirim)}`),
          UI.alurJo(jo),
          posisi ? h('div', { class: 'scan-jo-detail' }, posisi) : null,
        ),
      );
    }

    function hasilScan(state, hariIni) {
      const cek = D.cekScan(state, perangkat.stasiunId, noJo, hariIni);
      let aksi = null;
      if (cek.ok && form.mode === 'berhenti') aksi = formBerhenti();
      else if (cek.ok && form.mode === 'selesai') aksi = formSelesai(D.qtyMasuk(cek.jo, cek.idx));
      else if (cek.ok) aksi = h('div', { class: 'tombol-tumpuk' }, cek.aksi.map(tombolAksi));
      return [
        cek.jo ? kartuJo(state, cek, hariIni) : null,
        cek.ok ? null : h('div', { class: 'pesan pesan-galat', role: 'alert' }, cek.pesan),
        cek.ok && !perangkat.operator ? h('div', { class: 'pesan pesan-info' }, 'Pilih nama operator dulu.') : null,
        aksi,
      ];
    }

    function formCari() {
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
          placeholder: 'Scan QR / ketik No. JO',
          'aria-label': 'No. JO',
          autocomplete: 'off',
          oninput: (e) => {
            ketikan = e.target.value;
          },
        }),
        h('button', { type: 'submit', class: 'tombol' }, 'CARI'),
      );
    }

    function panelScan(state, hariIni) {
      return h(
        'section',
        { class: 'panel' },
        h(
          'header',
          { class: 'panel-kepala' },
          h('h1', null, 'Scan JO'),
          h('span', { class: 'panel-kanan jam' }, Layar.namaStasiun(state, perangkat.stasiunId)),
        ),
        h(
          'div',
          { class: 'panel-badan' },
          h(
            'div',
            { class: 'scan-pilihan' },
            bidangPilih('HP ini dipasang di', 'pilih-stasiun', daftarStasiun(state), perangkat.stasiunId, (v) => {
              perangkat = { ...perangkat, stasiunId: v };
              scan('');
            }),
            pengguna
              ? h('div', { class: 'bidang' }, h('span', { class: 'label' }, 'Operator'), h('strong', { class: 'operator-masuk' }, pengguna.nama))
              : bidangPilih('Operator', 'pilih-operator', [['', '— pilih nama —'], ...OPERATOR.map((o) => [o, o])], perangkat.operator, (v) => {
                  perangkat = { ...perangkat, operator: v };
                  gambar();
                }),
          ),
          formCari(),
          h('p', { class: 'catatan' }, 'Prototipe: ketik No. JO atau ketuk JO di daftar antrean. Versi asli memakai kamera HP.'),
          info ? h('div', { class: 'pesan pesan-info', role: 'status' }, info) : null,
          noJo ? hasilScan(state, hariIni) : null,
          h('div', { class: 'aturan' }, h('strong', null, 'ATURAN UTAMA'), 'Belum scan SELESAI, barang tidak boleh pindah.'),
        ),
      );
    }

    function itemAntrean(nomor, jo, sub, kelas, hariIni) {
      const qty = D.qtyMasuk(jo, Math.max(0, D.indeksLangkahAktif(jo)));
      return h(
        'li',
        null,
        h(
          'button',
          { type: 'button', class: `item-antrean ${kelas}`, onclick: () => scan(jo.noJo) },
          h('span', { class: 'item-urut' }, nomor),
          h(
            'span',
            { class: 'item-teks' },
            h('span', { class: 'item-judul' }, jo.noJo, UI.badgePrioritas(D.hitungPrioritas(jo, hariIni))),
            h('span', { class: 'item-sub' }, `${jo.item} · ${UI.formatAngka(qty)} pcs`),
            UI.alurJo(jo),
          ),
          h('span', { class: 'item-sub' }, sub),
        ),
      );
    }

    function isiAntreanMesin(state, hariIni) {
      const id = perangkat.stasiunId;
      const diMesin = D.joDiMesin(state, id);
      const tunggu = D.susunAntrean(state, id, hariIni);
      const awal = diMesin ? 2 : 1;
      const jadwal = D.infoAntrean(state, id, hariIni);
      const item = [
        diMesin
          ? itemAntrean(1, diMesin, teksStatusLangkah(D.langkahAktif(diMesin), now().getTime()), 'item-dimesin', hariIni)
          : null,
        ...tunggu.map((jo, i) =>
          itemAntrean(
            awal + i,
            jo,
            i === 0 ? 'Giliran berikutnya' : `kirim ${UI.formatTanggalPendek(jo.tglKirim)}`,
            i === 0 ? 'item-giliran' : '',
            hariIni,
          ),
        ),
      ].filter(Boolean);
      return [
        h(
          'p',
          { class: 'catatan' },
          jadwal.ditetapkan
            ? `Jadwal ditetapkan ${UI.formatJam(new Date(jadwal.ditetapkan.at))} oleh ${jadwal.ditetapkan.oleh}.`
            : 'Jadwal hari ini belum ditetapkan TL PPIC (urutan otomatis).',
        ),
        item.length ? h('ol', { class: 'daftar-antrean' }, item) : h('p', { class: 'kosong' }, 'Antrean kosong.'),
      ];
    }

    function isiAntreanGudang(state, hariIni) {
      const siap = [...state.jo.filter((jo) => D.statusJo(jo) === 'siap-kirim')].sort((a, b) =>
        a.tglKirim.localeCompare(b.tglKirim),
      );
      if (!siap.length) return h('p', { class: 'kosong' }, 'Belum ada JO yang siap kirim.');
      return h(
        'ol',
        { class: 'daftar-antrean' },
        siap.map((jo, i) => itemAntrean(i + 1, jo, `kirim ${UI.formatTanggalPendek(jo.tglKirim)}`, '', hariIni)),
      );
    }

    function panelAntrean(state, hariIni) {
      const gudang = perangkat.stasiunId === D.STASIUN_GUDANG;
      return h(
        'section',
        { class: 'panel' },
        h(
          'header',
          { class: 'panel-kepala' },
          h('h2', null, gudang ? 'Siap kirim' : `Antrean ${Layar.namaStasiun(state, perangkat.stasiunId)}`),
        ),
        h('div', { class: 'panel-badan' }, gudang ? isiAntreanGudang(state, hariIni) : isiAntreanMesin(state, hariIni)),
      );
    }

    function gambar() {
      const state = app.state();
      const hariIni = D.tanggalKey(now());
      wadah.replaceChildren(h('div', { class: 'scan-tata' }, panelScan(state, hariIni), panelAntrean(state, hariIni)));
    }

    /** Gambar ulang karena perubahan dari tab lain tanpa membuang fokus & posisi kursor operator. */
    function gambarUlangJagaFokus() {
      if (form.mode !== null) return;
      const aktif = document.activeElement;
      const id = aktif && wadah.contains(aktif) ? aktif.id : '';
      const kursor = id === 'input-scan' ? [aktif.selectionStart, aktif.selectionEnd] : null;
      gambar();
      const baru = id ? document.getElementById(id) : null;
      if (!baru) return;
      baru.focus();
      if (kursor) baru.setSelectionRange(kursor[0], kursor[1]);
    }

    gambar();
    return app.langganan(gambarUlangJagaFokus);
  }

  Layar.scan = { judul: 'Scan Operator', mount };
})(window);
