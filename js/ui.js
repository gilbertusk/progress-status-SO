/*
 * Utilitas tampilan. Semua teks dimasukkan sebagai textNode (tanpa innerHTML)
 * supaya isian pengguna tidak bisa menyisipkan HTML.
 */
(function (root) {
  'use strict';

  const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const LAMA_TOAST_MS = 4000;
  const pad2 = (n) => String(n).padStart(2, '0');

  function tambahAnak(el, anak) {
    anak.flat(Infinity).forEach((c) => {
      if (c === null || c === undefined || c === false) return;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    });
  }

  /** Pembuat elemen kecil: h('div', { class: 'x', onclick: fn }, 'teks', anak) */
  function h(tag, props, ...anak) {
    const el = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    });
    tambahAnak(el, anak);
    return el;
  }

  const formatAngka = (n) => Number(n).toLocaleString('id-ID');

  function formatTanggal(key) {
    const [y, m, d] = key.split('-').map(Number);
    return `${d} ${BULAN[m - 1]} ${y}`;
  }

  function formatTanggalPendek(key) {
    const [, m, d] = key.split('-').map(Number);
    return `${d} ${BULAN[m - 1]}`;
  }

  const formatJam = (date) => `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const formatTanggalJam = (date) => `${date.getDate()} ${BULAN[date.getMonth()]} ${date.getFullYear()}, ${formatJam(date)}`;

  function formatWaktu(iso) {
    const d = new Date(iso);
    return `${d.getDate()} ${BULAN[d.getMonth()]} ${formatJam(d)}`;
  }

  function formatDurasi(ms) {
    const menit = Math.max(0, Math.floor(ms / 60000));
    if (menit < 60) return `${menit} mnt`;
    const jam = Math.floor(menit / 60);
    const sisa = menit % 60;
    return sisa ? `${jam} jam ${sisa} mnt` : `${jam} jam`;
  }

  function teksSisaHari(n) {
    if (n < 0) return `Telat ${-n} hari`;
    if (n === 0) return 'Kirim hari ini';
    return `${n} hari lagi`;
  }

  /** "120.000" → 120000; selain angka → NaN */
  function parseAngka(str) {
    const bersih = String(str).replace(/[.\s]/g, '');
    return /^\d+$/.test(bersih) ? Number(bersih) : NaN;
  }

  const badgePrioritas = (p) => h('span', { class: `badge badge-${p.toLowerCase()}` }, p);

  const SIMBOL_STATUS = { selesai: '✓', dikerjakan: '▶', menunggu: '' };
  const TEKS_STATUS = { selesai: 'selesai', dikerjakan: 'sedang dikerjakan', menunggu: 'belum' };

  /**
   * Alur proses milik satu JO dalam satu baris: ✓Flexo › ▶Hot Cut › QC  (1/3).
   * Dibuat dari span saja supaya boleh dipakai di dalam tombol (kartu papan).
   */
  function alurJo(jo) {
    const r = root.Domain.ringkasAlur(jo);
    const keterangan = r.langkah.map((l) => `${l.proses} ${TEKS_STATUS[l.status]}`).join(', ');
    return h(
      'span',
      { class: 'alur-strip', title: `Alur proses: ${keterangan}` },
      r.langkah.map((l, i) => [
        i > 0 ? h('span', { class: 'alur-panah', 'aria-hidden': 'true' }, '›') : null,
        h(
          'span',
          { class: `alur-chip posisi-${l.posisi} status-${l.status}` },
          SIMBOL_STATUS[l.status] ? h('span', { 'aria-hidden': 'true' }, `${SIMBOL_STATUS[l.status]} `) : null,
          l.proses,
          h('span', { class: 'sr-only' }, ` (${TEKS_STATUS[l.status]})`),
        ),
      ]),
      h('span', { class: `alur-hitung${r.tuntas ? ' alur-tuntas' : ''}` }, `${r.selesai}/${r.total}`),
    );
  }

  function toast(pesan, jenis = 'ok') {
    const wadah = document.getElementById('toast-wadah');
    const el = h('div', { class: `toast toast-${jenis}`, role: jenis === 'galat' ? 'alert' : 'status' }, pesan);
    wadah.append(el);
    setTimeout(() => el.remove(), LAMA_TOAST_MS);
  }

  /**
   * Dialog modal sederhana. `aksi`: [{ label, kelas, onKlik(tutup) }]
   * @returns {{ dialog: HTMLDialogElement, tutup: () => void }}
   */
  function bukaDialog({ judul, isi, aksi = [], kelas = '' }) {
    const dialog = h('dialog', { class: `dialog ${kelas}`, 'aria-label': judul });
    const tutup = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove());
    dialog.append(
      h(
        'div',
        { class: 'dialog-kepala' },
        h('h2', null, judul),
        h('button', { type: 'button', class: 'tombol-ikon', 'aria-label': 'Tutup', onclick: tutup }, '✕'),
      ),
      h('div', { class: 'dialog-isi' }, isi),
      aksi.length
        ? h(
            'div',
            { class: 'dialog-aksi' },
            aksi.map((a) =>
              h('button', { type: 'button', class: `tombol ${a.kelas || ''}`, onclick: () => a.onKlik(tutup) }, a.label),
            ),
          )
        : null,
    );
    document.body.append(dialog);
    dialog.showModal();
    return { dialog, tutup };
  }

  /** Rincian ukuran dalam satu JO; hanya tampil bila JO berisi lebih dari satu item. */
  function tabelRincian(rincian) {
    if (!rincian || rincian.length < 2) return null;
    return h(
      'table',
      { class: 'tabel-rincian' },
      h('caption', null, `${rincian.length} item dalam JO ini`),
      h('thead', null, h('tr', null, ['Kode', 'Nama', 'Ukuran', 'Qty'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', null, rincian.map((r) => h('tr', null, h('td', null, r.kode), h('td', null, r.nama), h('td', null, r.ukuran), h('td', null, r.qty === null ? '–' : formatAngka(r.qty))))),
    );
  }

  root.UI = {
    tabelRincian,
    h,
    formatAngka,
    formatTanggal,
    formatTanggalPendek,
    formatJam,
    formatTanggalJam,
    formatWaktu,
    formatDurasi,
    teksSisaHari,
    parseAngka,
    badgePrioritas,
    alurJo,
    toast,
    bukaDialog,
  };
})(window);
