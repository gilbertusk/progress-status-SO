/* Kode QR sebagai SVG (tajam saat dicetak, tanpa layanan luar). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./vendor/qrcode.js'));
  else root.Qr = factory(root.QRKode);
})(typeof self !== 'undefined' ? self : this, function (QRKode) {
  'use strict';

  const { QRCode, QRErrorCorrectLevel } = QRKode;
  const NS = 'http://www.w3.org/2000/svg';
  /** Tepi putih minimal menurut standar QR (dalam modul). */
  const TEPI = 4;

  /** @returns {{ ukuran: number, path: string }} ukuran termasuk tepi putih */
  function buatPath(teks) {
    const qr = new QRCode(-1, QRErrorCorrectLevel.M);
    qr.addData(teks);
    qr.make();
    const n = qr.getModuleCount();
    const deret = Array.from({ length: n }, (_, i) => i);
    const path = deret
      .flatMap((b) => deret.filter((k) => qr.isDark(b, k)).map((k) => `M${k + TEPI} ${b + TEPI}h1v1h-1z`))
      .join('');
    return { ukuran: n + TEPI * 2, path };
  }

  /** @returns {SVGElement} */
  function buatSvg(teks, label) {
    const { ukuran, path } = buatPath(teks);
    const buat = (tag, atribut) => {
      const el = document.createElementNS(NS, tag);
      Object.entries(atribut).forEach(([k, v]) => el.setAttribute(k, v));
      return el;
    };
    const svg = buat('svg', { viewBox: `0 0 ${ukuran} ${ukuran}`, role: 'img', 'aria-label': label, 'shape-rendering': 'crispEdges' });
    svg.append(buat('rect', { width: ukuran, height: ukuran, fill: '#fff' }), buat('path', { d: path, fill: '#000' }));
    return svg;
  }

  return { buatPath, buatSvg };
});
