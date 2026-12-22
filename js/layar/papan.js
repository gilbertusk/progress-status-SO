/* Layar 1: Papan Produksi — posisi semua JO per area, tampil di TV atau HP. */
(function (root) {
  'use strict';

  const { h } = root.UI;
  const UI = root.UI;
  const D = root.Domain;
  const Layar = (root.Layar = root.Layar || {});

  const KOLOM = [['belum-siap', 'Belum siap'], ...Object.entries(D.AREA)].map(([id, judul]) => ({ id, judul }));
  const BARIS_RIWAYAT = 30;
  const INTERVAL_SEGAR_MS = 30000;

  function cocokCari(kata) {
    const k = kata.trim().toLowerCase();
    if (!k) return () => true;
    return (jo) => [jo.noJo, jo.kodeQr, jo.noSo, jo.customer, jo.item].some((v) => v.toLowerCase().includes(k));
  }

  const baris = (teks, kelas = '') => h('div', { class: `kartu-baris ${kelas}` }, teks);

  const lamaDi = (jo, ctx) => UI.formatDurasi(ctx.nowMs - Date.parse(D.sejakKapan(jo)));

  function barisStatus(jo, ctx) {
    const status = D.statusJo(jo);
    if (status === 'belum-siap') return [baris(jo.item), baris(`Kurang: ${D.kurangKesiapan(jo).join(', ')}`, 'teks-bahaya')];
    const l = D.langkahAktif(jo);
    if (status === 'menunggu') return [baris(l.proses), baris(`Menunggu diterima · ${lamaDi(jo, ctx)}`, 'teks-waspada')];
    const mesin = l.mesinIds.map((id) => D.namaMesin(ctx.state, id)).join(', ');
    return [baris(mesin || l.proses), baris(`Dikerjakan · ${lamaDi(jo, ctx)}`, 'teks-ok')];
  }

  function barisRisiko(jo, ctx) {
    const sisa = D.sisaHari(jo, ctx.hariIni);
    return sisa < 0 ? baris(`Telat ${-sisa} hari`, 'teks-bahaya') : null;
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

  function renderKolom(kolom, daftar, ctx) {
    const isi = D.urutkanOtomatis(daftar, ctx.hariIni);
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
      kotak('Menunggu diterima', ringkas.menunggu, 'kpi-waspada'),
      kotak('Dikerjakan', ringkas.dikerjakan, 'kpi-utama'),
      kotak('Belum siap', ringkas.belumSiap, 'kpi-waspada'),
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
        ringkas: D.ringkasanPapan(state, hariIni),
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
            KOLOM.map((k) => renderKolom(k, aktif.filter((jo) => D.kolomPapan(jo) === k.id), ctx)),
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

  const PILIHAN_PENTING = [['sales', 'Ikut pengajuan Sales', null], ['ya', 'Penting', true], ['tidak', 'Tidak penting', false]];

  function pilihPenting(jo, app) {
    const kini = PILIHAN_PENTING.find(([, , nilai]) => nilai === jo.pentingPpic)[0];
    return h(
      'select',
      {
        class: 'input',
        'aria-label': 'Keputusan penting oleh PPIC',
        onchange: async (e) => {
          const el = e.target;
          const [, , nilai] = PILIHAN_PENTING.find(([id]) => id === el.value);
          el.disabled = true;
          const ok = await app.aksi('aturPenting', { noJo: jo.noJo, nilai }, `Prioritas ${jo.noJo} diperbarui.`);
          el.disabled = false;
          if (!ok) el.value = kini;
        },
      },
      PILIHAN_PENTING.map(([id, label]) => h('option', { value: id, selected: id === kini }, label)),
    );
  }

  function infoUmum(jo, hariIni, app) {
    const sumber = jo.pentingPpic === null ? 'pengajuan Sales' : 'keputusan PPIC';
    const alasan = `${D.isPenting(jo) ? 'Penting' : 'Tidak penting'} (${sumber}) · ${
      D.isMendesak(jo, hariIni) ? 'mendesak' : 'belum mendesak'
    }`;
    const bolehUbah = D.boleh(app.pengguna(), 'prioritas') && !jo.terkirimAt;
    const pasangan = [
      ['No. SO', jo.noSo],
      ['Customer', jo.customer],
      ['Qty order', `${UI.formatAngka(jo.qty)} pcs`],
      ['Tanggal kirim', `${UI.formatTanggal(jo.tglKirim)} (${UI.teksSisaHari(D.sisaHari(jo, hariIni))})`],
      ['Prioritas', [UI.badgePrioritas(D.hitungPrioritas(jo, hariIni)), ` ${alasan}`]],
      bolehUbah ? ['Keputusan PPIC', pilihPenting(jo, app)] : null,
    ].filter(Boolean);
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
    const jo = app.state().jo.find((j) => j.noJo === noJo);
    if (jo && D.isSiap(jo)) UI.toast(`${noJo} siap. Serahkan ke ${D.AREA[jo.langkah[0].tahap]}.`);
  }

  function bagianKesiapan(jo, app) {
    const terkunci = jo.langkah.some((l) => l.status !== 'menunggu') || !D.boleh(app.pengguna(), 'kesiapan');
    return h(
      'section',
      { class: 'detail-bagian' },
      h('h3', null, 'Kesiapan'),
      !terkunci && !D.isSiap(jo)
        ? h('p', { class: 'catatan' }, 'Centang yang sudah lengkap. Plat/film tercentang otomatis saat area Plat melakukan SERAH.')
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

  function teksLangkah(l, state) {
    if (l.status === 'menunggu') return 'Menunggu';
    const mesin = l.mesinIds.length ? ` · ${l.mesinIds.map((id) => D.namaMesin(state, id)).join(', ')}` : '';
    const terima = `diterima ${UI.formatWaktu(l.diterimaAt)} oleh ${l.diterimaOleh}`;
    if (l.status === 'dikerjakan') return `Dikerjakan${mesin} · ${terima}`;
    const qty = l.qtyBaik === null ? '' : ` · baik ${UI.formatAngka(l.qtyBaik)}, reject ${UI.formatAngka(l.qtyReject)}`;
    return `Selesai${mesin} · ${terima} · diserahkan ${UI.formatWaktu(l.selesaiAt)} oleh ${l.diserahkanOleh}${qty}`;
  }

  function bagianAlur(jo, state) {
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
            ` — ${teksLangkah(l, state)}`,
          ),
        ),
      ),
      jo.terkirimAt ? h('p', { class: 'teks-ok' }, `Dikirim ${UI.formatWaktu(jo.terkirimAt)}`) : null,
    );
  }

  function teksRiwayat(r, state) {
    const bagian = [`${r.ditolak ? 'DITOLAK ' : ''}${D.AKSI_LABEL[r.aksi]}`, r.proses === D.AREA[r.area] ? null : r.proses, D.AREA[r.area], r.oleh];
    if (r.ditolak) return [...bagian, r.alasan].filter(Boolean).join(' · ');
    if (r.mesinIds.length) bagian.push(r.mesinIds.map((id) => D.namaMesin(state, id)).join(', '));
    if (r.qtyBaik !== null) bagian.push(`baik ${UI.formatAngka(r.qtyBaik)}, reject ${UI.formatAngka(r.qtyReject)}`);
    return bagian.filter(Boolean).join(' · ');
  }

  function bagianRiwayat(jo, state) {
    const catatan = state.riwayat.filter((r) => r.noJo === jo.noJo).slice(-BARIS_RIWAYAT).reverse();
    return h(
      'section',
      { class: 'detail-bagian' },
      h('h3', null, 'Riwayat scan'),
      catatan.length
        ? h(
            'ul',
            { class: 'riwayat' },
            catatan.map((r) => h('li', { class: r.ditolak ? 'riwayat-ditolak' : '' }, h('time', { datetime: r.at }, UI.formatWaktu(r.at)), teksRiwayat(r, state))),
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
      UI.tabelRincian(d.rincian),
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
    UI.bukaDialog({
      judul: `${jo.noJo} · ${jo.item}`,
      kelas: 'dialog-detail',
      isi: [
        infoUmum(jo, app.hariIni(), app),
        bagianKesiapan(jo, app),
        bagianDokumen(jo),
        bagianAlur(jo, state),
        bagianRiwayat(jo, state),
      ],
      aksi: D.boleh(app.pengguna(), 'inputJo')
        ? [
            {
              label: 'Tampilkan QR',
              onKlik: (tutup) => {
                tutup();
                Layar.bukaSlip(jo);
              },
            },
          ]
        : [],
    });
  };

  Layar.papan = { judul: 'Papan Produksi', mount };
})(window);
