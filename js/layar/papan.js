/* Layar 1: Papan Produksi — untuk semua divisi, tampil di TV atau HP. */
(function (root) {
  'use strict';

  const { h } = root.UI;
  const UI = root.UI;
  const D = root.Domain;
  const Layar = (root.Layar = root.Layar || {});

  const KOLOM = [
    { id: 'belum-siap', judul: 'Belum siap' },
    { id: 'antre', judul: 'Antre' },
    { id: 'cetak', judul: 'Cetak / Tenun' },
    { id: 'finishing', judul: 'Finishing' },
    { id: 'qc', judul: 'QC' },
    { id: 'siap-kirim', judul: 'Siap kirim' },
  ];
  const INTERVAL_SEGAR_MS = 30000;

  Layar.namaStasiun = (state, id) => (id === D.STASIUN_GUDANG ? 'Gudang & Kirim' : D.namaMesin(state, id));

  function cocokCari(kata) {
    const k = kata.trim().toLowerCase();
    if (!k) return () => true;
    return (jo) => [jo.noJo, jo.noSo, jo.customer, jo.item].some((v) => v.toLowerCase().includes(k));
  }

  /** noJo → nomor urut di mesinnya (1 = yang sedang di mesin). */
  function petaUrutan(state, hariIni) {
    return new Map(
      state.mesin.flatMap((m) => {
        const awal = D.joDiMesin(state, m.id) ? 2 : 1;
        return D.susunAntrean(state, m.id, hariIni).map((jo, i) => [jo.noJo, awal + i]);
      }),
    );
  }

  const baris = (teks, kelas = '') => h('div', { class: `kartu-baris ${kelas}` }, teks);

  function barisStatus(jo, ctx) {
    const kolom = D.kolomPapan(jo, ctx.state);
    if (kolom === 'belum-siap') {
      return [baris(jo.item), baris(`Kurang: ${D.kurangKesiapan(jo).join(', ')}`, 'teks-bahaya')];
    }
    if (kolom === 'siap-kirim') return [baris(jo.item), baris('Lolos QC', 'teks-ok')];

    const l = D.langkahAktif(jo);
    const mesin = baris(D.namaMesin(ctx.state, l.mesinId));
    if (l.status === 'jalan') return [mesin, baris(`Jalan ${UI.formatDurasi(D.durasiJalanMs(l, ctx.nowMs))}`, 'teks-ok')];
    if (l.status === 'berhenti') return [mesin, baris(`Berhenti: ${l.alasanBerhenti}`, 'teks-bahaya')];
    const n = ctx.urutan.get(jo.noJo);
    return [mesin, baris(kolom === 'antre' ? `Urutan ${n}` : `Menunggu · urutan ${n}`, 'teks-tegas')];
  }

  function barisRisiko(jo, ctx) {
    const sisa = D.sisaHari(jo, ctx.hariIni);
    if (sisa < 0) return baris(`Telat ${-sisa} hari`, 'teks-bahaya');
    if (ctx.ringkas.berisiko.has(jo.noJo)) return baris('Berisiko telat', 'teks-waspada');
    return null;
  }

  function renderKartu(jo, ctx) {
    const p = D.hitungPrioritas(jo, ctx.hariIni);
    return h(
      'button',
      { type: 'button', class: `kartu kartu-${p.toLowerCase()}`, onclick: () => Layar.bukaDetailJo(jo.noJo, ctx.app) },
      h('span', { class: 'kartu-atas' }, h('span', { class: 'kartu-no' }, jo.noJo), UI.badgePrioritas(p)),
      UI.alurJo(jo),
      barisStatus(jo, ctx),
      barisRisiko(jo, ctx),
      h('span', { class: 'kartu-kaki' }, `${jo.noSo} · kirim ${UI.formatTanggalPendek(jo.tglKirim)}`),
    );
  }

  function urutkanKolom(daftar, kolomId, ctx) {
    if (kolomId !== 'antre') return D.urutkanOtomatis(daftar, ctx.hariIni);
    const mesin = (jo) => D.namaMesin(ctx.state, jo.langkah[0].mesinId);
    return [...daftar].sort((a, b) => mesin(a).localeCompare(mesin(b)) || ctx.urutan.get(a.noJo) - ctx.urutan.get(b.noJo));
  }

  function renderKolom(kolom, daftar, ctx) {
    const isi = urutkanKolom(daftar, kolom.id, ctx);
    return h(
      'section',
      { class: `kolom kolom-${kolom.id}`, 'aria-label': `${kolom.judul}, ${isi.length} JO` },
      h('h2', { class: 'kolom-judul' }, kolom.judul, h('span', { class: 'kolom-jumlah' }, isi.length)),
      h('div', { class: 'kolom-isi' }, isi.length ? isi.map((jo) => renderKartu(jo, ctx)) : h('p', { class: 'kolom-kosong' }, 'Kosong')),
    );
  }

  function renderKpi(ringkas) {
    const kotak = (label, nilai, kelasAktif) =>
      h(
        'div',
        { class: `kpi ${nilai ? kelasAktif : ''}` },
        h('span', { class: 'kpi-label' }, label),
        h('span', { class: 'kpi-nilai' }, nilai),
      );
    return h(
      'div',
      { class: 'kpi-baris' },
      kotak('JO aktif', ringkas.aktif, 'kpi-utama'),
      kotak('P1 kritis', ringkas.p1, 'kpi-bahaya'),
      kotak('Telat', ringkas.telat, 'kpi-bahaya'),
      kotak('Berhenti', ringkas.berhenti, 'kpi-waspada'),
      kotak('Berisiko telat', ringkas.berisiko.size, 'kpi-waspada'),
    );
  }

  function renderInfoCari(kata, aktif, terkirim) {
    const k = kata.trim();
    if (!k) return null;
    const teksAktif = aktif.length ? `${aktif.length} JO aktif cocok dengan "${k}".` : `Tidak ada JO aktif yang cocok dengan "${k}".`;
    const teksKirim = terkirim.length
      ? ` Sudah dikirim: ${terkirim.map((jo) => `${jo.noJo} (${UI.formatWaktu(jo.terkirimAt)})`).join(', ')}.`
      : '';
    return h('p', { class: 'info-cari', role: 'status' }, teksAktif + teksKirim);
  }

  function mount(wadah, app) {
    let kata = '';
    const jam = h('span', { class: 'panel-kanan jam' });
    const isi = h('div', { class: 'papan-isi' });
    const inputCari = h('input', {
      type: 'search',
      class: 'input-cari',
      placeholder: 'Cari No. SO / JO / customer / item',
      'aria-label': 'Cari No. SO, No. JO, customer, atau item',
      oninput: (e) => {
        kata = e.target.value;
        gambar();
      },
    });

    function gambar() {
      const now = app.now();
      const state = app.state();
      const hariIni = D.tanggalKey(now);
      const ctx = {
        app,
        state,
        hariIni,
        nowMs: now.getTime(),
        urutan: petaUrutan(state, hariIni),
        ringkas: D.ringkasanPapan(state, now),
      };
      const cocok = cocokCari(kata);
      const aktif = state.jo.filter((jo) => !jo.terkirimAt && cocok(jo));
      const terkirim = kata.trim() ? state.jo.filter((jo) => jo.terkirimAt && cocok(jo)) : [];
      jam.textContent = UI.formatTanggalJam(now);
      isi.replaceChildren(
        ...[
          renderKpi(ctx.ringkas),
          renderInfoCari(kata, aktif, terkirim),
          h(
            'div',
            { class: 'kolom-wadah' },
            KOLOM.map((k) => renderKolom(k, aktif.filter((jo) => D.kolomPapan(jo, state) === k.id), ctx)),
          ),
        ].filter(Boolean),
      );
    }

    wadah.replaceChildren(
      h(
        'section',
        { class: 'panel panel-papan' },
        h('header', { class: 'panel-kepala' }, h('h1', null, 'Papan Produksi'), inputCari, jam),
        isi,
      ),
    );
    gambar();
    const lepas = app.langganan(gambar);
    const timer = setInterval(gambar, INTERVAL_SEGAR_MS);
    return () => {
      lepas();
      clearInterval(timer);
    };
  }

  // ------------------------------------------------------------ detail JO

  function infoUmum(jo, hariIni) {
    const p = D.hitungPrioritas(jo, hariIni);
    const sumber = jo.pentingTL === null ? 'pengajuan Sales' : 'keputusan TL PPIC';
    const alasan = `${D.isPenting(jo) ? 'Penting' : 'Tidak penting'} (${sumber}) · ${
      D.isMendesak(jo, hariIni) ? 'mendesak' : 'belum mendesak'
    }`;
    const pasangan = [
      ['No. SO', jo.noSo],
      ['Customer', jo.customer],
      ['Qty order', `${UI.formatAngka(jo.qty)} pcs`],
      ['Tanggal kirim', `${UI.formatTanggal(jo.tglKirim)} (${UI.teksSisaHari(D.sisaHari(jo, hariIni))})`],
      ['Prioritas', [UI.badgePrioritas(p), ` ${alasan}`]],
    ];
    return h('dl', { class: 'daftar-info' }, pasangan.map(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
  }

  async function ubahKesiapan(app, noJo, kunci, input) {
    input.disabled = true;
    const ok = await app.aksi('aturKesiapan', { noJo, kunci, nilai: input.checked });
    input.disabled = false;
    if (!ok) {
      input.checked = !input.checked;
      return;
    }
    const state = app.state();
    const jo = state.jo.find((j) => j.noJo === noJo);
    if (D.isSiap(jo)) UI.toast(`${noJo} lengkap, masuk antrean ${D.namaMesin(state, jo.langkah[0].mesinId)}.`);
  }

  function bagianKesiapan(jo, app) {
    const terkunci = jo.langkah.some((l) => l.status !== 'menunggu');
    return h(
      'section',
      { class: 'detail-bagian' },
      h('h3', null, 'Kesiapan'),
      !terkunci && !D.isSiap(jo)
        ? h('p', { class: 'catatan' }, 'Daftar Kejar: centang yang sudah lengkap. Begitu lengkap semua, JO otomatis masuk antrean.')
        : null,
      h(
        'div',
        { class: 'cek-baris' },
        Object.entries(D.KESIAPAN_LABEL).map(([kunci, label]) =>
          h(
            'label',
            { class: 'cek' },
            h('input', {
              type: 'checkbox',
              checked: jo.kesiapan[kunci] === true,
              disabled: terkunci,
              onchange: (e) => ubahKesiapan(app, jo.noJo, kunci, e.target),
            }),
            label,
          ),
        ),
      ),
    );
  }

  function teksLangkah(l, nowMs) {
    if (l.status === 'selesai') {
      return `Selesai · baik ${UI.formatAngka(l.qtyBaik)}, reject ${UI.formatAngka(l.qtyReject)}`;
    }
    if (l.status === 'jalan') return `Jalan ${UI.formatDurasi(D.durasiJalanMs(l, nowMs))} · ${l.operator}`;
    if (l.status === 'berhenti') return `Berhenti: ${l.alasanBerhenti} · ${l.operator}`;
    return 'Menunggu';
  }

  function bagianAlur(jo, state, nowMs) {
    return h(
      'section',
      { class: 'detail-bagian' },
      h('h3', null, 'Alur proses'),
      UI.alurJo(jo),
      h(
        'ol',
        { class: 'alur' },
        jo.langkah.map((l) =>
          h(
            'li',
            { class: `alur-langkah status-${l.status}` },
            h('strong', null, l.proses),
            ` · ${D.namaMesin(state, l.mesinId)} — ${teksLangkah(l, nowMs)}`,
          ),
        ),
      ),
      jo.terkirimAt ? h('p', { class: 'teks-ok' }, `Dikirim ${UI.formatWaktu(jo.terkirimAt)}`) : null,
    );
  }

  function teksRiwayat(r, state) {
    const bagian = [D.AKSI_LABEL[r.aksi], Layar.namaStasiun(state, r.stasiunId), r.operator];
    if (r.alasan) bagian.push(r.alasan);
    if (r.qtyBaik !== null) bagian.push(`baik ${UI.formatAngka(r.qtyBaik)}, reject ${UI.formatAngka(r.qtyReject)}`);
    return bagian.join(' · ');
  }

  function bagianRiwayat(jo, state) {
    const catatan = state.riwayat.filter((r) => r.noJo === jo.noJo).slice(-12).reverse();
    return h(
      'section',
      { class: 'detail-bagian' },
      h('h3', null, 'Riwayat scan'),
      catatan.length
        ? h(
            'ul',
            { class: 'riwayat' },
            catatan.map((r) => h('li', null, h('time', { datetime: r.at }, UI.formatWaktu(r.at)), teksRiwayat(r, state))),
          )
        : h('p', { class: 'catatan' }, 'Belum ada scan.'),
    );
  }

  function bagianDokumen(jo) {
    const d = jo.dokumen;
    if (!d) return null;
    const pasangan = [
      ['File', d.namaFile],
      ['No. PO', d.noPo],
      ['Kode item', d.kodeItem],
      ['Ukuran', d.ukuran],
      ['Spec finishing', d.spec],
      ['Tanggal JO', d.tglJo ? UI.formatTanggal(d.tglJo) : ''],
      ['Keterangan', d.catatan],
    ].filter(([, v]) => v);
    return h(
      'section',
      { class: 'detail-bagian' },
      h('h3', null, 'Dokumen JO (PDF)'),
      h('dl', { class: 'daftar-info' }, pasangan.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
      d.material.length
        ? h(
            'ul',
            { class: 'impor-material' },
            d.material.map((m) => h('li', null, `${m.kode} · ${m.nama}${m.jumlah !== null ? ` · ${UI.formatAngka(m.jumlah)} ${m.satuan}` : ''}`)),
          )
        : null,
    );
  }

  Layar.bukaDetailJo = function bukaDetailJo(noJo, app) {
    const state = app.state();
    const jo = state.jo.find((j) => j.noJo === noJo);
    if (!jo) {
      UI.toast(`JO ${noJo} tidak ditemukan.`, 'galat');
      return;
    }
    const now = app.now();
    UI.bukaDialog({
      judul: `${jo.noJo} · ${jo.item}`,
      kelas: 'dialog-detail',
      isi: [
        infoUmum(jo, D.tanggalKey(now)),
        bagianKesiapan(jo, app),
        bagianDokumen(jo),
        bagianAlur(jo, state, now.getTime()),
        bagianRiwayat(jo, state),
      ],
    });
  };

  Layar.papan = { judul: 'Papan Produksi', mount };
})(window);
