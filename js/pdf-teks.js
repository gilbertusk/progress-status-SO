/*
 * Pembaca teks PDF minimal, tanpa library luar.
 * Cukup untuk PDF hasil cetak sistem (Chrome/Skia: font Type0 + ToUnicode, stream Flate).
 * Hasil: potongan teks beserta posisinya per halaman (y dihitung dari atas).
 * Butuh DecompressionStream (browser modern & Node 18+).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PdfTeks = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BATAS_UKURAN_BYTE = 10 * 1024 * 1024;
  const BATAS_HASIL_INFLATE = 50 * 1024 * 1024;
  const JENDELA_DICT = 64 * 1024;
  const BATAS_RENTANG_CMAP = 0xffff;
  const BATAS_KEDALAMAN_POHON = 32;
  const IDENTITAS = [1, 0, 0, 1, 0, 0];
  const SPASI_TJ = -200;

  // ------------------------------------------------------------ byte & stream

  function bytesKeLatin1(bytes) {
    const potong = 0x8000;
    let hasil = '';
    for (let i = 0; i < bytes.length; i += potong) {
      hasil += String.fromCharCode.apply(null, bytes.subarray(i, i + potong));
    }
    return hasil;
  }

  function latin1KeBytes(teks) {
    const bytes = new Uint8Array(teks.length);
    for (let i = 0; i < teks.length; i += 1) bytes[i] = teks.charCodeAt(i) & 0xff;
    return bytes;
  }

  /** Buka Flate dengan batas ukuran hasil (cegah "bom dekompresi"). */
  async function inflate(bytes) {
    const pembaca = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const bagian = [];
    let total = 0;
    for (;;) {
      const { done, value } = await pembaca.read();
      if (done) break;
      total += value.length;
      if (total > BATAS_HASIL_INFLATE) {
        await pembaca.cancel();
        throw new Error('Isi PDF terlalu besar setelah dibuka.');
      }
      bagian.push(value);
    }
    const hasil = new Uint8Array(total);
    bagian.reduce((pos, b) => {
      hasil.set(b, pos);
      return pos + b.length;
    }, 0);
    return hasil;
  }

  /** Akhir data stream: /Length langsung bila cocok dengan "endstream", selain itu cari "endstream". */
  function akhirStream(teks, dict, mulaiData) {
    const panjang = /\/Length\s+(\d+)(\s+\d+\s+R)?/.exec(dict);
    if (panjang && !panjang[2]) {
      const akhir = mulaiData + Number(panjang[1]);
      if (akhir <= teks.length && /^\s*endstream/.test(teks.slice(akhir, akhir + 20))) return akhir;
    }
    const posisi = teks.indexOf('endstream', mulaiData);
    if (posisi === -1) return teks.length;
    const eol = /\r?\n$/.exec(teks.slice(Math.max(mulaiData, posisi - 2), posisi));
    return eol ? posisi - eol[0].length : posisi;
  }

  /** Semua objek "N G obj": { dict, stream (teks byte mentah) }. Satu kali jalan dari depan ke belakang. */
  function bacaObjek(teks) {
    const objek = new Map();
    const pola = /(\d+)\s+\d+\s+obj\b/g;
    let endobj = -2;
    const endobjSetelah = (dari) => {
      if (endobj !== -1 && endobj < dari) endobj = teks.indexOf('endobj', dari);
      return endobj;
    };
    let m = pola.exec(teks);
    while (m) {
      const nomor = Number(m[1]);
      const awal = pola.lastIndex;
      const berikut = pola.exec(teks);
      const akhirObj = endobjSetelah(awal);
      const batas = Math.min(
        akhirObj === -1 ? teks.length : akhirObj,
        berikut ? berikut.index : teks.length,
        awal + JENDELA_DICT,
      );
      const posStream = teks.slice(awal, batas).search(/>>\s*stream\r?\n/);
      if (posStream === -1) {
        objek.set(nomor, { dict: teks.slice(awal, batas), stream: null });
        m = berikut;
      } else {
        const dict = teks.slice(awal, awal + posStream + 2);
        const mulaiData = teks.indexOf('\n', awal + posStream + 2) + 1;
        const akhirData = akhirStream(teks, dict, mulaiData);
        objek.set(nomor, { dict, stream: teks.slice(mulaiData, akhirData) });
        pola.lastIndex = Math.max(akhirData, awal);
        m = pola.exec(teks);
      }
    }
    return objek;
  }

  async function isiStream(obj) {
    if (!obj || obj.stream === null) return '';
    const mentah = latin1KeBytes(obj.stream);
    return bytesKeLatin1(/\/FlateDecode/.test(obj.dict) ? await inflate(mentah) : mentah);
  }

  // --------------------------------------------------------------------- CMap

  const hexKeTeks = (hex) => {
    let hasil = '';
    for (let i = 0; i + 4 <= hex.length; i += 4) hasil += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    return hasil;
  };

  function bacaCmap(teks) {
    const peta = new Map();
    const ruang = /begincodespacerange\s*<([0-9A-Fa-f]+)>/.exec(teks);
    const lebarKode = ruang ? ruang[1].length / 2 : 2;
    (teks.match(/beginbfchar([\s\S]*?)endbfchar/g) || []).forEach((blok) => {
      for (const p of blok.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) peta.set(parseInt(p[1], 16), hexKeTeks(p[2]));
    });
    (teks.match(/beginbfrange([\s\S]*?)endbfrange/g) || []).forEach((blok) => {
      for (const p of blok.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]+>|\[[^\]]*\])/g)) {
        const rendah = parseInt(p[1], 16);
        const tinggi = parseInt(p[2], 16);
        if (tinggi < rendah || tinggi - rendah > BATAS_RENTANG_CMAP) continue;
        if (p[3].startsWith('[')) {
          [...p[3].matchAll(/<([0-9A-Fa-f]*)>/g)].forEach((h, i) => peta.set(rendah + i, hexKeTeks(h[1])));
        } else {
          const tujuan = p[3].slice(1, -1);
          const dasar = parseInt(tujuan.slice(-4), 16);
          for (let kode = rendah; kode <= tinggi; kode += 1) {
            peta.set(kode, hexKeTeks(tujuan.slice(0, -4)) + String.fromCharCode(dasar + kode - rendah));
          }
        }
      }
    });
    return { peta, lebarKode };
  }

  function dekode(byteTeks, font) {
    if (!font) return byteTeks;
    let hasil = '';
    for (let i = 0; i + font.lebarKode <= byteTeks.length; i += font.lebarKode) {
      let kode = 0;
      for (let j = 0; j < font.lebarKode; j += 1) kode = kode * 256 + byteTeks.charCodeAt(i + j);
      hasil += font.peta.has(kode) ? font.peta.get(kode) : String.fromCharCode(kode);
    }
    return hasil;
  }

  // ------------------------------------------------------------ content stream

  const SPASI = /[\s\0]/;
  const PEMISAH = /[\s\0()<>[\]{}/%]/;

  function bacaLiteral(isi, i) {
    let hasil = '';
    let kedalaman = 1;
    let k = i + 1;
    while (k < isi.length && kedalaman > 0) {
      const c = isi[k];
      if (c === '\\') {
        const n = isi[k + 1];
        if (n === undefined) break;
        if (n === '\r' || n === '\n') {
          k += n === '\r' && isi[k + 2] === '\n' ? 3 : 2;
          continue;
        }
        const oktal = /^[0-7]{1,3}/.exec(isi.slice(k + 1, k + 4));
        if (oktal) {
          hasil += String.fromCharCode(parseInt(oktal[0], 8));
          k += 1 + oktal[0].length;
          continue;
        }
        hasil += { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[n] || n;
        k += 2;
        continue;
      }
      if (c === '(') kedalaman += 1;
      if (c === ')') kedalaman -= 1;
      if (kedalaman > 0) hasil += c;
      k += 1;
    }
    return { nilai: hasil, akhir: k };
  }

  function* token(isi) {
    let i = 0;
    while (i < isi.length) {
      const c = isi[i];
      if (SPASI.test(c)) {
        i += 1;
      } else if (c === '%') {
        while (i < isi.length && isi[i] !== '\n' && isi[i] !== '\r') i += 1;
      } else if (c === '<' && isi[i + 1] === '<') {
        yield { jenis: 'dictBuka' };
        i += 2;
      } else if (c === '>' && isi[i + 1] === '>') {
        yield { jenis: 'dictTutup' };
        i += 2;
      } else if (c === '<') {
        const tutup = isi.indexOf('>', i);
        const akhir = tutup === -1 ? isi.length : tutup;
        const hex = isi.slice(i + 1, akhir).replace(/[^0-9A-Fa-f]/g, '');
        const genap = hex.length % 2 ? `${hex}0` : hex;
        yield { jenis: 'teks', nilai: genap.replace(/../g, (b) => String.fromCharCode(parseInt(b, 16))) };
        i = akhir + 1;
      } else if (c === '(') {
        const { nilai, akhir } = bacaLiteral(isi, i);
        yield { jenis: 'teks', nilai };
        i = akhir;
      } else if (c === '[' || c === ']') {
        yield { jenis: c };
        i += 1;
      } else {
        let k = i + 1;
        while (k < isi.length && !PEMISAH.test(isi[k])) k += 1;
        const kata = isi.slice(i, k);
        if (c === '/') yield { jenis: 'nama', nilai: { nama: kata.slice(1) } };
        else if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(kata)) yield { jenis: 'angka', nilai: parseFloat(kata) };
        else yield { jenis: 'op', nilai: kata };
        i = k;
      }
    }
  }

  const kali = (a, b) => [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];

  /** n angka terakhir pada tumpukan operan, atau null bila kurang / bukan angka. */
  function angkaTerakhir(operan, n) {
    const potong = operan.slice(-n);
    return potong.length === n && potong.every(Number.isFinite) ? potong : null;
  }

  /** Jalankan operator teks & grafis seperlunya untuk mendapat posisi tiap potongan teks. */
  function jalankanKonten(isi, fonts, tinggiHalaman) {
    const hasil = [];
    const tumpukanCtm = [];
    let ctm = IDENTITAS;
    let tm = IDENTITAS;
    let tlm = IDENTITAS;
    let font = null;
    let ukuran = 0;
    let leading = 0;
    let blok = 0;
    let operan = [];
    let larik = null;
    let kedalamanDict = 0;

    const pindahBaris = (tx, ty) => {
      tlm = kali([1, 0, 0, 1, tx, ty], tlm);
      tm = tlm;
    };
    const keluarkan = (byteTeks) => {
      if (typeof byteTeks !== 'string') return;
      const teks = dekode(byteTeks, font);
      if (!teks) return;
      const posisi = kali(tm, ctm);
      const skala = Math.hypot(posisi[2], posisi[3]);
      if (!posisi.every(Number.isFinite)) return;
      hasil.push({ teks, x: posisi[4], y: tinggiHalaman - posisi[5], ukuran: ukuran * skala, blok });
    };

    for (const t of token(isi)) {
      if (kedalamanDict > 0) {
        if (t.jenis === 'dictBuka') kedalamanDict += 1;
        if (t.jenis === 'dictTutup') kedalamanDict -= 1;
      } else if (t.jenis === 'dictBuka') {
        kedalamanDict = 1;
      } else if (t.jenis === '[') {
        larik = [];
      } else if (t.jenis === ']') {
        operan.push(larik || []);
        larik = null;
      } else if (larik && t.jenis !== 'op') {
        larik.push(t.nilai);
      } else if (t.jenis !== 'op') {
        operan.push(t.nilai);
      } else {
        const o = operan;
        const akhir = o[o.length - 1];
        const n2 = angkaTerakhir(o, 2);
        const n6 = angkaTerakhir(o, 6);
        switch (t.nilai) {
          case 'q': tumpukanCtm.push(ctm); break;
          case 'Q': ctm = tumpukanCtm.pop() || IDENTITAS; break;
          case 'cm': if (n6) ctm = kali(n6, ctm); break;
          case 'BT': tm = IDENTITAS; tlm = IDENTITAS; blok += 1; break;
          case 'Tf': {
            const nama = o[o.length - 2];
            font = nama && typeof nama === 'object' && nama.nama ? fonts.get(nama.nama) || null : null;
            ukuran = Number.isFinite(akhir) ? akhir : 0;
            break;
          }
          case 'Tm': if (n6) { tm = n6; tlm = n6; } break;
          case 'Td': if (n2) pindahBaris(n2[0], n2[1]); break;
          case 'TD': if (n2) { leading = -n2[1]; pindahBaris(n2[0], n2[1]); } break;
          case 'TL': if (Number.isFinite(akhir)) leading = akhir; break;
          case 'T*': pindahBaris(0, -leading); break;
          case 'Tj': keluarkan(akhir); break;
          case "'": pindahBaris(0, -leading); keluarkan(akhir); break;
          case '"': pindahBaris(0, -leading); keluarkan(akhir); break;
          case 'TJ': {
            if (!Array.isArray(akhir)) break;
            const satu = font && font.lebarKode === 2 ? '\0\x03' : ' ';
            const bagian = akhir.map((v) => {
              if (typeof v === 'string') return v;
              return Number.isFinite(v) && v < SPASI_TJ ? satu : '';
            });
            keluarkan(bagian.join(''));
            break;
          }
          default: break;
        }
        operan = [];
      }
    }
    return hasil;
  }

  // ------------------------------------------------------------------ halaman

  const ref = (teks) => [...teks.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));

  function isiDictBersarang(teks, kunci) {
    const awal = teks.indexOf(`/${kunci}`);
    if (awal === -1) return null;
    const buka = teks.indexOf('<<', awal);
    const sebelumBuka = teks.slice(awal + kunci.length + 1, buka === -1 ? undefined : buka);
    if (buka === -1 || /\S/.test(sebelumBuka)) return { ref: ref(sebelumBuka.split('/')[0])[0] };
    let kedalaman = 0;
    let i = buka;
    while (i < teks.length - 1) {
      const pasangan = teks.slice(i, i + 2);
      if (pasangan === '<<') {
        kedalaman += 1;
        i += 2;
      } else if (pasangan === '>>') {
        kedalaman -= 1;
        if (kedalaman === 0) return { isi: teks.slice(buka + 2, i) };
        i += 2;
      } else {
        i += 1;
      }
    }
    return null;
  }

  /** Halaman sesuai urutan /Kids dari katalog (maksimal `maks`); cadangan: urut nomor objek. */
  function urutanHalaman(objek, maks) {
    const isHalaman = (o) => /\/Type\s*\/Page\b(?!s)/.test(o.dict);
    const katalog = [...objek.values()].find((o) => /\/Type\s*\/Catalog\b/.test(o.dict));
    const akar = katalog && /\/Pages\s+(\d+)\s+\d+\s+R/.exec(katalog.dict);
    const hasil = [];
    const dikunjungi = new Set();
    const jelajah = (nomor, kedalaman) => {
      if (hasil.length >= maks || dikunjungi.has(nomor) || kedalaman > BATAS_KEDALAMAN_POHON) return;
      dikunjungi.add(nomor);
      const o = objek.get(nomor);
      if (!o) return;
      if (isHalaman(o)) {
        hasil.push(o);
        return;
      }
      const anak = /\/Kids\s*\[([^\]]*)\]/.exec(o.dict);
      if (anak) ref(anak[1]).forEach((n) => jelajah(n, kedalaman + 1));
    };
    if (akar) jelajah(Number(akar[1]), 0);
    if (hasil.length) return hasil;
    return [...objek.entries()]
      .filter(([, o]) => isHalaman(o))
      .sort(([a], [b]) => a - b)
      .slice(0, maks)
      .map(([, o]) => o);
  }

  async function bacaFont(objek, dictHalaman) {
    let sumber = isiDictBersarang(dictHalaman, 'Resources');
    if (sumber && sumber.ref) sumber = { isi: (objek.get(sumber.ref) || { dict: '' }).dict };
    let daftar = sumber ? isiDictBersarang(sumber.isi, 'Font') : null;
    if (daftar && daftar.ref) daftar = { isi: (objek.get(daftar.ref) || { dict: '' }).dict };
    const fonts = new Map();
    if (!daftar) return fonts;
    for (const m of daftar.isi.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
      const dictFont = (objek.get(Number(m[2])) || { dict: '' }).dict;
      const tu = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(dictFont);
      if (tu) fonts.set(m[1], bacaCmap(await isiStream(objek.get(Number(tu[1])))));
    }
    return fonts;
  }

  /**
   * @param {Uint8Array} bytes isi file PDF
   * @param {{ maksHalaman?: number }} [opsi] jumlah halaman yang dibaca (bawaan 1: JO hanya satu halaman)
   * @returns {Promise<Array<{ lebar: number, tinggi: number, item: Array<{teks: string, x: number, y: number, ukuran: number, blok: number}> }>>}
   */
  async function ekstrakTeks(bytes, { maksHalaman = 1 } = {}) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new Error('File PDF kosong.');
    if (bytes.length > BATAS_UKURAN_BYTE) throw new Error('File PDF terlalu besar (maksimal 10 MB).');
    const teks = bytesKeLatin1(bytes);
    if (!teks.startsWith('%PDF-')) throw new Error('File ini bukan PDF.');
    if (/\/Encrypt\b/.test(teks)) throw new Error('PDF terkunci/terenkripsi tidak bisa dibaca.');

    const objek = bacaObjek(teks);
    const halaman = urutanHalaman(objek, maksHalaman);
    if (!halaman.length) throw new Error('Halaman PDF tidak ditemukan (format belum didukung).');

    const hasil = [];
    for (const o of halaman) {
      const kotak = /\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/.exec(o.dict);
      const lebar = kotak ? Number(kotak[3]) : 595;
      const tinggi = kotak ? Number(kotak[4]) : 842;
      const fonts = await bacaFont(objek, o.dict);
      const konten = /\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(o.dict);
      const isiKonten = [];
      for (const n of konten ? ref(konten[1]) : []) isiKonten.push(await isiStream(objek.get(n)));
      hasil.push({ lebar, tinggi, item: jalankanKonten(isiKonten.join('\n'), fonts, tinggi) });
    }
    return hasil;
  }

  return { ekstrakTeks };
});
