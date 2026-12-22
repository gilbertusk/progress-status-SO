/* Layar 4: Antrean Prioritas — tersusun otomatis, disahkan TL PPIC tiap pagi. */
(function (root) {
  'use strict';

  const { h } = root.UI;
  const UI = root.UI;
  const D = root.Domain;
  const Layar = (root.Layar = root.Layar || {});

  const OLEH = 'TL PPIC';
  const KOLOM_TABEL = ['Urut', 'Prioritas', 'No. JO', 'Item', 'Qty masuk', 'Tgl kirim', 'Estimasi selesai', 'Status', 'Penting'];

  /** Mesin terpilih bertahan saat pindah layar. */
  let mesinTerpilih = 'flexo-1';

  const chip = (teks, kelas) => h('span', { class: `chip ${kelas}` }, teks);

  function chipStatus(langkah, estimasi, sisaHari) {
    let status = chip('Siap', 'chip-siap');
    if (langkah.status === 'jalan') status = chip('Jalan', 'chip-jalan');
    if (langkah.status === 'berhenti') status = chip(`Berhenti: ${langkah.alasanBerhenti}`, 'chip-berhenti');
    const risiko = estimasi.berisiko ? chip(sisaHari < 0 ? 'Telat' : 'Berisiko telat', 'chip-risiko') : null;
    return h('div', { class: 'tumpuk-chip' }, status, risiko);
  }

  function mount(wadah, app) {
    /** null = mode lihat; { urutan, alasan } = mode ubah urutan */
    let edit = null;

    /** Dalam mode ubah urutan, estimasi dihitung dari urutan yang sedang digeser. */
    const stateTampil = (state, hariIni) =>
      edit ? D.denganUrutan(state, mesinTerpilih, edit.urutan, hariIni) : state;

    function mulaiEdit() {
      const urutan = D.susunAntrean(app.state(), mesinTerpilih, app.hariIni()).map((jo) => jo.noJo);
      edit = { urutan, alasan: '' };
      gambar();
      const pertama = wadah.querySelector('.geser button:not(:disabled)');
      if (pertama) pertama.focus();
    }

    /** Geser berdasarkan No. JO (bukan indeks tampilan), membuang JO yang sudah keluar antrean. */
    function geser(arah, noJo) {
      const masihAntre = new Set(D.susunAntrean(app.state(), mesinTerpilih, app.hariIni()).map((jo) => jo.noJo));
      const urutan = edit.urutan.filter((no) => masihAntre.has(no));
      const idx = urutan.indexOf(noJo);
      const tujuan = idx + arah;
      if (idx !== -1 && tujuan >= 0 && tujuan < urutan.length) {
        [urutan[idx], urutan[tujuan]] = [urutan[tujuan], urutan[idx]];
      }
      edit = { ...edit, urutan };
      gambar();
      const tombol = wadah.querySelector(`[data-geser="${CSS.escape(`${noJo}:${arah}`)}"]`);
      const cadangan = wadah.querySelector(`[data-geser="${CSS.escape(`${noJo}:${-arah}`)}"]`);
      const sasaran = tombol && !tombol.disabled ? tombol : cadangan;
      if (sasaran) sasaran.focus();
    }

    /** Satu aksi ke server dalam satu waktu: cegah ketukan ganda mengirim dua kali. */
    let sibuk = false;
    async function sekali(jalankan) {
      if (sibuk) return false;
      sibuk = true;
      try {
        return await jalankan();
      } finally {
        sibuk = false;
      }
    }

    async function simpanUrutan() {
      const perintah = { mesinId: mesinTerpilih, urutan: edit.urutan, alasan: edit.alasan, oleh: app.namaPelaku(OLEH) };
      const ok = await sekali(() => app.aksi('ubahUrutan', perintah, 'Urutan baru disimpan beserta alasannya.'));
      if (!ok) return;
      edit = null;
      gambar();
    }

    function tetapkan() {
      const nama = D.namaMesin(app.state(), mesinTerpilih);
      const perintah = { mesinId: mesinTerpilih, oleh: app.namaPelaku(OLEH) };
      sekali(() => app.aksi('tetapkanJadwal', perintah, `Jadwal ${nama} hari ini ditetapkan.`));
    }

    async function aturPenting(noJo, nilai) {
      const pesan = `${noJo} ditandai ${nilai ? 'penting' : 'tidak penting'} oleh TL PPIC.`;
      if (!(await sekali(() => app.aksi('aturPentingTL', { noJo, nilai }, pesan)))) gambar();
    }

    function tombolGeser(idx, total, noJo) {
      const tombol = (arah, simbol, label, nonaktif) =>
        h(
          'button',
          {
            type: 'button',
            class: 'tombol-ikon',
            'aria-label': `${label} ${noJo}`,
            'data-geser': `${noJo}:${arah}`,
            disabled: nonaktif,
            onclick: () => geser(arah, noJo),
          },
          simbol,
        );
      return h('span', { class: 'geser' }, tombol(-1, '↑', 'Naikkan', idx === 0), tombol(1, '↓', 'Turunkan', idx === total - 1));
    }

    function kolomPenting(jo) {
      const sumber = jo.pentingTL === null ? `Sales: ${jo.pentingSales ? 'ya' : 'tidak'}` : 'Diputuskan TL';
      return h(
        'label',
        { class: 'cek' },
        h('input', {
          type: 'checkbox',
          checked: D.isPenting(jo),
          disabled: Boolean(edit),
          'aria-label': `${jo.noJo} penting`,
          onchange: (e) => aturPenting(jo.noJo, e.target.checked),
        }),
        h('span', { class: 'sub' }, sumber),
      );
    }

    function barisTabel(e, i, ctx) {
      const { jo } = e;
      const diMesinIni = Boolean(ctx.diMesin && ctx.diMesin.noJo === jo.noJo);
      const sisa = D.sisaHari(jo, ctx.hariIni);
      const idxTunggu = ctx.diMesin ? i - 1 : i;
      const kelas = [diMesinIni ? 'baris-dimesin' : '', e.berisiko ? 'baris-berisiko' : ''].join(' ').trim();
      let selGeser = null;
      if (edit) selGeser = h('td', null, diMesinIni ? h('span', { class: 'sub' }, 'di mesin') : tombolGeser(idxTunggu, ctx.jumlahTunggu, jo.noJo));
      return h(
        'tr',
        { class: kelas || null },
        h('td', null, h('strong', null, i + 1)),
        h('td', null, UI.badgePrioritas(D.hitungPrioritas(jo, ctx.hariIni))),
        h('td', null, h('strong', null, jo.noJo), h('span', { class: 'sub' }, jo.noSo)),
        h('td', null, jo.item, h('span', { class: 'sub' }, jo.customer), UI.alurJo(jo)),
        h('td', { class: 'angka' }, UI.formatAngka(D.qtyMasuk(jo, D.indeksLangkahAktif(jo)))),
        h('td', null, UI.formatTanggalPendek(jo.tglKirim), h('span', { class: 'sub' }, UI.teksSisaHari(sisa))),
        h(
          'td',
          null,
          `${UI.formatTanggalPendek(e.selesaiKey)}, ${UI.formatJam(new Date(e.selesaiMs))}`,
          h('span', { class: 'sub' }, `sisa ±${Math.ceil(e.sisaJam)} jam kerja`),
        ),
        h('td', null, chipStatus(D.langkahAktif(jo), e, sisa)),
        h('td', null, kolomPenting(jo)),
        selGeser,
      );
    }

    function tabel(estimasi, ctx) {
      const judul = edit ? [...KOLOM_TABEL, 'Geser'] : KOLOM_TABEL;
      return h(
        'div',
        { class: 'tabel-wadah' },
        h(
          'table',
          { class: 'tabel' },
          h('thead', null, h('tr', null, judul.map((t) => h('th', { scope: 'col', class: t === 'Qty masuk' ? 'angka' : null }, t)))),
          h('tbody', null, estimasi.map((e, i) => barisTabel(e, i, ctx))),
        ),
      );
    }

    function infoBar(state, hariIni) {
      if (edit) {
        return h('div', { class: 'info-bar info-waspada' }, 'Mode ubah urutan: geser dengan ↑ ↓, lihat estimasi berubah, lalu isi alasan.');
      }
      const info = D.infoAntrean(state, mesinTerpilih, hariIni);
      if (info.ditetapkan) {
        const jam = UI.formatJam(new Date(info.ditetapkan.at));
        return h(
          'div',
          { class: 'info-bar info-ok', role: 'status' },
          `✓ Jadwal hari ini ditetapkan ${jam} oleh ${info.ditetapkan.oleh}. JO baru P1 otomatis menyela; lainnya masuk paling belakang.`,
        );
      }
      if (info.diubahManual) {
        return h('div', { class: 'info-bar info-waspada' }, 'Urutan sudah diubah manual, tapi belum ditetapkan untuk hari ini.');
      }
      return h(
        'div',
        { class: 'info-bar info-waspada' },
        'Belum ditetapkan hari ini. Urutan tersusun otomatis: P1 → P4, lalu tanggal kirim terdekat.',
      );
    }

    function formAlasan() {
      return h(
        'form',
        {
          class: 'form-alasan',
          onsubmit: (e) => {
            e.preventDefault();
            simpanUrutan();
          },
        },
        h(
          'div',
          { class: 'bidang' },
          h('label', { for: 'alasan-urutan' }, `Alasan ubah urutan (wajib, minimal ${D.MIN_PANJANG_ALASAN} huruf)`),
          h(
            'textarea',
            {
              id: 'alasan-urutan',
              placeholder: 'mis. Customer minta JO-0106 dipercepat, plat sudah siap',
              oninput: (e) => {
                edit = { ...edit, alasan: e.target.value };
              },
            },
            edit.alasan,
          ),
        ),
        h(
          'div',
          { class: 'aksi-antrean' },
          h(
            'button',
            {
              type: 'button',
              class: 'tombol tombol-sekunder',
              onclick: () => {
                edit = null;
                gambar();
              },
            },
            'Batal',
          ),
          h('button', { type: 'submit', class: 'tombol' }, 'Simpan urutan'),
        ),
      );
    }

    function tombolUtama(ctx, adaJo) {
      const sudah = Boolean(D.infoAntrean(ctx.state, mesinTerpilih, ctx.hariIni).ditetapkan);
      return h(
        'div',
        { class: 'aksi-antrean' },
        h(
          'button',
          { type: 'button', class: 'tombol tombol-sekunder', disabled: ctx.jumlahTunggu < 2, onclick: mulaiEdit },
          'UBAH URUTAN (wajib isi alasan)',
        ),
        h(
          'button',
          { type: 'button', class: 'tombol tombol-hijau', disabled: !adaJo, onclick: tetapkan },
          sudah ? 'TETAPKAN ULANG JADWAL HARI INI' : 'TETAPKAN JADWAL HARI INI',
        ),
      );
    }

    function logPerubahan(state) {
      const log = state.logUrutan.filter((l) => l.mesinId === mesinTerpilih).slice(-8).reverse();
      return h(
        'section',
        { class: 'detail-bagian' },
        h('h2', { class: 'judul-form' }, 'Riwayat ubah urutan'),
        log.length
          ? h(
              'ul',
              { class: 'log-urutan' },
              log.map((l) =>
                h(
                  'li',
                  null,
                  h('strong', null, `${UI.formatWaktu(l.at)} · ${l.oleh}: `),
                  l.alasan,
                  h('span', { class: 'sub' }, `${l.sebelum.join(' → ')}  ⇒  ${l.sesudah.join(' → ')}`),
                ),
              ),
            )
          : h('p', { class: 'catatan' }, 'Belum ada perubahan urutan untuk mesin ini.'),
      );
    }

    function pilihMesin(state, hariIni) {
      return h(
        'select',
        {
          id: 'pilih-mesin',
          class: 'pilih-mesin',
          onchange: (e) => {
            mesinTerpilih = e.target.value;
            edit = null;
            gambar();
          },
        },
        state.mesin.map((m) => {
          const jumlah = D.susunAntrean(state, m.id, hariIni).length + (D.joDiMesin(state, m.id) ? 1 : 0);
          return h('option', { value: m.id, selected: m.id === mesinTerpilih }, `${m.nama} (${jumlah})`);
        }),
      );
    }

    function gambar() {
      const state = app.state();
      const now = app.now();
      const hariIni = D.tanggalKey(now);
      const estimasi = D.estimasiAntrean(stateTampil(state, hariIni), mesinTerpilih, now);
      const diMesin = D.joDiMesin(state, mesinTerpilih);
      const ctx = { state, hariIni, diMesin, jumlahTunggu: estimasi.length - (diMesin ? 1 : 0) };
      const adaRisiko = estimasi.some((e) => e.berisiko);

      wadah.replaceChildren(
        h(
          'section',
          { class: 'panel' },
          h(
            'header',
            { class: 'panel-kepala' },
            h('h1', null, h('label', { for: 'pilih-mesin' }, 'Antrean mesin:')),
            pilihMesin(state, hariIni),
            h('span', { class: 'panel-kanan' }, OLEH),
          ),
          h(
            'div',
            { class: 'panel-badan' },
            infoBar(state, hariIni),
            estimasi.length ? tabel(estimasi, ctx) : h('p', { class: 'kosong' }, 'Tidak ada JO di mesin ini.'),
            adaRisiko
              ? h(
                  'p',
                  { class: 'catatan catatan-risiko' },
                  'Baris merah: diperkirakan selesai di mesin ini setelah tanggal kirim. Pertimbangkan ubah urutan atau tandai penting.',
                )
              : null,
            edit ? formAlasan() : tombolUtama(ctx, estimasi.length > 0),
            logPerubahan(state),
          ),
        ),
      );
    }

    gambar();
    return app.langganan(() => {
      if (!edit) gambar();
    });
  }

  Layar.antrean = { judul: 'Antrean Prioritas', mount };
})(window);
