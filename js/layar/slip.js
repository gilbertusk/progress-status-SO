/* Slip QR: dicetak sekali, ditempel di kertas JO, dipakai di semua area. */
(function (root) {
  'use strict';

  const { h } = root.UI;
  const UI = root.UI;
  const D = root.Domain;
  const Layar = (root.Layar = root.Layar || {});

  const HOST_LOKAL = new Set(['localhost', '127.0.0.1', '[::1]', '']);

  /** Alamat yang dicetak di QR: dari konfigurasi (domain tetap), atau alamat halaman ini. */
  function alamatAplikasi() {
    const tetap = String((root.KONFIGURASI && root.KONFIGURASI.alamatAplikasi) || '').trim();
    return tetap || root.location.href;
  }

  function isAlamatLokal(alamat) {
    try {
      return HOST_LOKAL.has(new URL(alamat).hostname);
    } catch {
      return true;
    }
  }

  Layar.bukaSlip = function bukaSlip(jo, judul = `QR ${jo.noJo}`) {
    const alamat = alamatAplikasi();
    const noPo = jo.dokumen && jo.dokumen.noPo ? ` · PO ${jo.dokumen.noPo}` : '';
    UI.bukaDialog({
      judul,
      isi: [
        h('p', { class: 'catatan' }, 'Tempel di kertas JO. Satu QR ini dipakai di semua area.'),
        isAlamatLokal(alamat)
          ? h('p', { class: 'pesan pesan-galat catatan' }, 'Alamat aplikasi masih lokal, jadi QR ini hanya untuk percobaan. Cetak slip sungguhan setelah aplikasi punya alamat tetap.')
          : null,
        h(
          'div',
          { class: 'slip' },
          h(
            'div',
            { class: 'slip-kepala' },
            h('div', { class: 'slip-qr' }, root.Qr.buatSvg(D.alamatQr(alamat, jo.kodeQr), `Kode QR ${jo.noJo}`)),
            h(
              'div',
              null,
              h('div', { class: 'slip-no' }, jo.noJo),
              h('div', { class: 'slip-kode' }, `Kode: ${jo.kodeQr}`),
              h('div', null, `${jo.noSo} · ${jo.customer}${noPo}`),
              h('div', null, `${jo.item} · ${UI.formatAngka(jo.qty)} pcs`),
              h('div', null, `Kirim ${UI.formatTanggal(jo.tglKirim)}`),
            ),
          ),
          h('div', { class: 'slip-rute' }, jo.langkah.map((l) => l.proses).join(' → ')),
        ),
      ],
      aksi: [
        { label: 'Tutup', kelas: 'tombol-sekunder', onKlik: (tutup) => tutup() },
        { label: 'Cetak', onKlik: () => root.print() },
      ],
    });
  };
})(window);
