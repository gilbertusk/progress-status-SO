/* Unggah PDF JO di layar Input JO: baca file, tampilkan ringkasan, serahkan data ke form. */
(function (root) {
  'use strict';

  const { h } = root.UI;
  const UI = root.UI;
  const Layar = (root.Layar = root.Layar || {});

  const ID_FILE = 'file-pdf-jo';
  const BATAS_MB = 10;

  function ringkasan(namaFile, { data, peringatan }) {
    const pasangan = [
      ['No. PO customer', data.noPo],
      ['Kode item', data.kodeItem],
      ['Ukuran', data.ukuran],
      ['Spec finishing', data.spec],
      ['Qty SO', data.qtySo !== null ? `${UI.formatAngka(data.qtySo)} pcs` : ''],
      ['Tanggal JO', data.tglJo ? UI.formatTanggal(data.tglJo) : ''],
      ['Selesai produksi', data.tglSelesaiProduksi ? UI.formatTanggal(data.tglSelesaiProduksi) : ''],
      ['Keterangan', data.catatan],
    ].filter(([, v]) => v);
    return h(
      'div',
      { class: 'impor-hasil' },
      h('p', { class: 'impor-judul' }, h('strong', null, 'Terbaca dari '), namaFile),
      h('dl', { class: 'daftar-info' }, pasangan.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
      data.material.length
        ? h(
            'div',
            null,
            h('p', { class: 'label' }, 'Material (BOM)'),
            h(
              'ul',
              { class: 'impor-material' },
              data.material.map((m) =>
                h('li', null, h('code', null, m.kode), ` ${m.nama}`, m.jumlah !== null ? ` · ${UI.formatAngka(m.jumlah)} ${m.satuan}` : ''),
              ),
            ),
          )
        : null,
      peringatan.length ? h('ul', { class: 'impor-peringatan' }, peringatan.map((p) => h('li', null, p))) : null,
      h('p', { class: 'catatan' }, 'Periksa isian yang ditandai biru sebelum menyimpan. Kesiapan material/plat/sampel tetap dicentang manual.'),
    );
  }

  /**
   * @param {{ mesin: () => Array, onTerbaca: (hasil: {data: object, peringatan: string[], namaFile: string}) => void }} opsi
   * @returns {{ el: HTMLElement, kosongkan: () => void }}
   */
  function buatImporPdf({ mesin, onTerbaca }) {
    const input = h('input', { type: 'file', id: ID_FILE, accept: 'application/pdf,.pdf', class: 'sr-only' });
    const status = h('div', { class: 'impor-status', 'aria-live': 'polite' });
    const zona = h(
      'label',
      { class: 'impor-zona', for: ID_FILE },
      h('span', { class: 'impor-ikon', 'aria-hidden': 'true' }, 'PDF'),
      h('span', null, h('strong', null, 'Unggah PDF JO'), h('span', { class: 'impor-sub' }, 'Tarik file ke sini atau klik untuk memilih. Isian di bawah terisi otomatis.')),
    );

    const tampilGalat = (pesan) => status.replaceChildren(h('p', { class: 'impor-galat', role: 'alert' }, pesan));

    async function proses(file) {
      if (!file || zona.classList.contains('impor-sibuk')) return;
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
        tampilGalat(`"${file.name}" bukan file PDF.`);
        return;
      }
      if (file.size > BATAS_MB * 1024 * 1024) {
        tampilGalat(`"${file.name}" terlalu besar (maksimal ${BATAS_MB} MB).`);
        return;
      }
      zona.classList.add('impor-sibuk');
      status.replaceChildren(h('p', { class: 'catatan' }, `Membaca ${file.name}…`));
      try {
        const halaman = await root.PdfTeks.ekstrakTeks(new Uint8Array(await file.arrayBuffer()));
        const hasil = root.BacaJo.bacaJo(halaman, mesin());
        status.replaceChildren(ringkasan(file.name, hasil));
        onTerbaca({ ...hasil, namaFile: file.name });
        UI.toast(`Data JO dari ${file.name} sudah diisikan. Periksa lalu simpan.`);
      } catch (galat) {
        tampilGalat(`PDF tidak bisa dibaca: ${galat instanceof Error ? galat.message : 'format tidak dikenal'}`);
      } finally {
        zona.classList.remove('impor-sibuk');
        input.value = '';
      }
    }

    input.addEventListener('change', () => proses(input.files[0]));
    zona.addEventListener('dragover', (e) => {
      e.preventDefault();
      zona.classList.add('impor-seret');
    });
    zona.addEventListener('dragleave', () => zona.classList.remove('impor-seret'));
    zona.addEventListener('drop', (e) => {
      e.preventDefault();
      zona.classList.remove('impor-seret');
      proses(e.dataTransfer.files[0]);
    });

    return { el: h('div', { class: 'impor bidang-penuh' }, input, zona, status), kosongkan: () => status.replaceChildren() };
  }

  Layar.buatImporPdf = buatImporPdf;
})(window);
