'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buatPath } = require('../js/qr.js');

describe('buatPath', () => {
  it('ukuran sesuai standar QR (versi x 4 + 17) ditambah tepi putih 4 modul', () => {
    const { ukuran, path } = buatPath('https://contoh.app/#/j/K7P2QX');
    assert.equal((ukuran - 8 - 17) % 4, 0);
    assert.ok(path.startsWith('M4 4h1v1h-1z'), 'pola sudut kiri atas mulai setelah tepi');
  });

  it('isi berbeda menghasilkan gambar berbeda, isi sama tetap sama', () => {
    assert.notEqual(buatPath('https://contoh.app/#/j/K7P2QX').path, buatPath('https://contoh.app/#/j/K7P2QY').path);
    assert.equal(buatPath('A').path, buatPath('A').path);
  });
});
