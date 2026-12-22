/* Layar 3: Input JO — diisi Admin PPIC sekali saat JO terbit, lalu cetak slip QR. */
(function (root) {
  'use strict';

  const { h } = root.UI;
  const UI = root.UI;
  const D = root.Domain;
  const Layar = (root.Layar = root.Layar || {});

  const ALUR_AWAL = ['Plat', 'Flexo', 'Hot Cut', 'QC'].map((proses) => ({ proses }));
  const BIDANG_TEKS = [
    ['noJo', 'No. JO', {}],
    ['noSo', 'No. SO', { placeholder: 'mis. SO-1301' }],
    ['customer', 'Customer', { placeholder: 'mis. Customer A' }],
    ['item', 'Item', { placeholder: 'mis. Size label' }],
    ['qty', 'Qty (pcs)', { inputmode: 'numeric', placeholder: 'mis. 120.000' }],
    ['tglKirim', 'Tanggal kirim', { type: 'date' }],
  ];

  function bidang(id, label, kontrol, kelas = '') {
    const pesan = h('span', { class: 'galat-bidang', id: `${id}-galat` });
    if (kontrol instanceof HTMLElement && kontrol.matches('input, select, textarea')) {
      kontrol.setAttribute('aria-describedby', `${id}-galat`);
    }
    const judul = kontrol instanceof HTMLElement && kontrol.id === id ? h('label', { for: id }, label) : h('span', { class: 'label' }, label);
    return { el: h('div', { class: `bidang ${kelas}` }, judul, kontrol, pesan), kontrol, pesan };
  }

  function mount(wadah, app) {
    let langkah = ALUR_AWAL;
    let dokumen = null;
    const daftarProses = () => app.state().proses.map((p) => p.nama).filter((nama) => nama !== D.PROSES_GUDANG);

    const f = Object.fromEntries(
      BIDANG_TEKS.map(([id, label, attr]) => [
        id,
        bidang(id, label, h('input', { id, name: id, autocomplete: 'off', ...attr })),
      ]),
    );
    f.tglKirim.kontrol.min = app.hariIni();
    f.qty.kontrol.addEventListener('blur', () => {
      const n = UI.parseAngka(f.qty.kontrol.value);
      if (!Number.isNaN(n)) f.qty.kontrol.value = UI.formatAngka(n);
    });

    const daftarLangkah = h('ol', { class: 'langkah-daftar', tabindex: '-1' });
    f.langkah = bidang('langkah', 'Rute proses (urut, diakhiri QC; Gudang ditambahkan otomatis)', daftarLangkah, 'bidang-penuh');

    const kesiapan = h(
      'div',
      { class: 'cek-baris' },
      Object.entries(D.KESIAPAN_LABEL).map(([k, label]) =>
        h('label', { class: 'cek' }, h('input', { type: 'checkbox', name: `kesiapan-${k}` }), label),
      ),
    );
    const penting = h(
      'div',
      { class: 'cek-baris', role: 'radiogroup', 'aria-label': 'Diajukan penting oleh Sales' },
      h('label', { class: 'cek' }, h('input', { type: 'radio', name: 'penting', value: 'ya' }), 'Ya'),
      h('label', { class: 'cek' }, h('input', { type: 'radio', name: 'penting', value: 'tidak', checked: true }), 'Tidak'),
    );
    const pratinjau = h('div', { class: 'pratinjau', 'aria-live': 'polite' });
    const impor = Layar.buatImporPdf({ proses: () => app.state().proses, onTerbaca: isiDariPdf });

    const form = h(
      'form',
      { class: 'panel-badan', novalidate: true },
      h(
        'div',
        { class: 'form-grid' },
        impor.el,
        BIDANG_TEKS.map(([id]) => f[id].el),
        f.langkah.el,
        bidang('kesiapan', 'Kesiapan (centang yang sudah ada)', kesiapan, 'bidang-penuh').el,
        bidang('penting', 'Diajukan penting oleh Sales?', penting, 'bidang-penuh').el,
        h('div', { class: 'bidang-penuh' }, pratinjau),
      ),
      h('div', { class: 'aksi-form' }, h('button', { type: 'submit', class: 'tombol' }, 'SIMPAN & CETAK QR')),
    );

    function kumpulkan() {
      const terpilih = form.querySelector('input[name="penting"]:checked');
      return {
        noJo: f.noJo.kontrol.value,
        noSo: f.noSo.kontrol.value,
        customer: f.customer.kontrol.value,
        item: f.item.kontrol.value,
        qty: UI.parseAngka(f.qty.kontrol.value),
        tglKirim: f.tglKirim.kontrol.value,
        pentingSales: Boolean(terpilih && terpilih.value === 'ya'),
        kesiapan: Object.fromEntries(
          Object.keys(D.KESIAPAN_LABEL).map((k) => [k, form.querySelector(`input[name="kesiapan-${k}"]`).checked]),
        ),
        langkah,
        dokumen,
      };
    }

    function isiDariPdf({ data, namaFile }) {
      const nilai = {
        noJo: data.noJo || D.nomorJoBerikutnya(app.state()),
        noSo: data.noSo,
        customer: data.customer,
        item: data.item,
        qty: data.qty ? UI.formatAngka(data.qty) : '',
        tglKirim: data.tglKirim || '',
      };
      Object.entries(nilai).forEach(([k, v]) => {
        f[k].kontrol.value = v;
        f[k].kontrol.classList.toggle('dari-pdf', Boolean(v));
      });
      form.querySelector(`input[name="penting"][value="${data.pentingSales ? 'ya' : 'tidak'}"]`).checked = true;
      form.querySelectorAll('input[name^="kesiapan-"]').forEach((el) => {
        el.checked = false;
      });
      dokumen = {
        namaFile,
        noPo: data.noPo,
        kodeItem: data.kodeItem,
        ukuran: data.ukuran,
        spec: data.spec,
        catatan: data.catatan,
        tglJo: data.tglJo,
        rincian: data.rincian,
        material: data.material,
      };
      langkah = data.langkah.length ? data.langkah : ALUR_AWAL;
      gambarLangkah();
      tampilkanGalat({});
      perbaruiPratinjau();
      const kosong = BIDANG_TEKS.map(([id]) => f[id].kontrol).find((el) => !el.value);
      if (kosong) kosong.focus();
    }

    /** Langkah lengkap dengan area, supaya kesiapan dihitung seperti JO yang sudah tersimpan. */
    function langkahUji(daftar) {
      const { proses } = app.state();
      return daftar.map((l) => D.langkahBaru(l.proses, (proses.find((p) => p.nama === l.proses) || {}).tahap));
    }

    function perbaruiPratinjau() {
      const data = kumpulkan();
      const hariIni = app.hariIni();
      if (!D.isTanggalKeyValid(data.tglKirim)) {
        pratinjau.className = 'pratinjau';
        pratinjau.replaceChildren(h('strong', null, 'Prioritas otomatis'), h('p', null, 'Isi tanggal kirim untuk melihat prioritas.'));
        return;
      }
      const joUji = { ...data, pentingPpic: null, terkirimAt: null, langkah: langkahUji(data.langkah) };
      const p = D.hitungPrioritas(joUji, hariIni);
      const kurang = D.kurangKesiapan(joUji);
      pratinjau.className = `pratinjau pratinjau-${p.toLowerCase()}`;
      pratinjau.replaceChildren(
        h('strong', null, 'Prioritas otomatis: ', UI.badgePrioritas(p)),
        h(
          'p',
          null,
          `${data.pentingSales ? 'Diajukan penting oleh Sales' : 'Tidak diajukan penting'} · kirim ${UI.teksSisaHari(
            D.sisaHari(joUji, hariIni),
          )} (${D.isMendesak(joUji, hariIni) ? 'mendesak' : 'belum mendesak'}; batas ${D.AMBANG_MENDESAK_HARI} hari).`,
        ),
        h(
          'p',
          null,
          kurang.length
            ? `Kesiapan kurang: ${kurang.join(', ')}. JO masuk kolom Belum siap dan belum bisa di-scan TERIMA.`
            : `Siap diterima di area pertama${data.kesiapan.plat ? '' : ' (plat dibuat di area Plat)'}.`,
        ),
        h('p', { class: 'catatan' }, 'Keputusan akhir "penting" ada di PPIC (buka JO di papan).'),
      );
    }

    function ubahLangkah(daftarBaru) {
      langkah = daftarBaru;
      gambarLangkah();
      perbaruiPratinjau();
    }

    function barisLangkah(l, i) {
      const nomor = i + 1;
      return h(
        'li',
        { class: 'langkah-baris' },
        h(
          'select',
          {
            class: 'input',
            'aria-label': `Proses ke-${nomor}`,
            onchange: (e) => ubahLangkah(langkah.map((x, j) => (j === i ? { proses: e.target.value } : x))),
          },
          daftarProses().map((p) => h('option', { value: p, selected: p === l.proses }, p)),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'tombol-ikon',
            'aria-label': `Hapus proses ke-${nomor}`,
            disabled: langkah.length === 1,
            onclick: () => ubahLangkah(langkah.filter((_, j) => j !== i)),
          },
          '✕',
        ),
      );
    }

    function tambahLangkah() {
      const baru = { proses: 'Slitting' };
      const akhirQc = langkah.length && langkah[langkah.length - 1].proses === 'QC';
      ubahLangkah(akhirQc ? [...langkah.slice(0, -1), baru, langkah[langkah.length - 1]] : [...langkah, baru]);
    }

    function gambarLangkah() {
      daftarLangkah.replaceChildren(
        ...langkah.map(barisLangkah),
        h('li', null, h('button', { type: 'button', class: 'tombol tombol-sekunder', onclick: tambahLangkah }, '+ Tambah proses')),
      );
    }

    function tampilkanGalat(errors) {
      Object.entries(f).forEach(([k, b]) => {
        b.pesan.textContent = errors[k] || '';
        if (b.kontrol.matches('input')) b.kontrol.setAttribute('aria-invalid', errors[k] ? 'true' : 'false');
      });
    }

    function kosongkan() {
      form.reset();
      form.querySelectorAll('.dari-pdf').forEach((el) => el.classList.remove('dari-pdf'));
      f.noJo.kontrol.value = D.nomorJoBerikutnya(app.state());
      langkah = ALUR_AWAL;
      dokumen = null;
      impor.kosongkan();
      gambarLangkah();
      tampilkanGalat({});
      perbaruiPratinjau();
    }

    form.addEventListener('input', (e) => {
      e.target.classList.remove('dari-pdf');
      perbaruiPratinjau();
    });
    form.addEventListener('change', perbaruiPratinjau);
    const tombolSimpan = form.querySelector('button[type="submit"]');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (tombolSimpan.disabled) return;
      const data = kumpulkan();
      const { ok, errors } = D.validasiJoBaru(data, app.state(), app.hariIni());
      tampilkanGalat(errors);
      if (!ok) {
        const pertama = f[Object.keys(errors)[0]];
        if (pertama) pertama.kontrol.focus();
        UI.toast('Periksa isian yang ditandai merah.', 'galat');
        return;
      }
      tombolSimpan.disabled = true;
      const tersimpan = await app.aksi('buatJo', data);
      tombolSimpan.disabled = false;
      if (!tersimpan) return;
      const noBaru = String(data.noJo).trim().toUpperCase();
      const jo = app.state().jo.find((j) => j.noJo === noBaru);
      if (jo) Layar.bukaSlip(jo, `${jo.noJo} tersimpan`);
      kosongkan();
    });

    wadah.replaceChildren(
      h(
        'section',
        { class: 'panel panel-sempit' },
        h('header', { class: 'panel-kepala' }, h('h1', null, 'JO baru'), h('span', { class: 'panel-kanan' }, 'Admin PPIC')),
        form,
      ),
    );
    kosongkan();
    return null;
  }

  Layar.input = { judul: 'Input JO', mount };
})(window);
