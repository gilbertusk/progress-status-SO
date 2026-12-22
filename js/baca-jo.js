/*
 * Membaca isi PDF "JOB ORDER" (hasil ekstrak PdfTeks) menjadi data JO.
 * Murni: tidak menyentuh DOM, bisa dites di Node.
 * Tata letak yang dikenali: JO cetakan sistem (judul JOB ORDER, tabel item, tabel material).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BacaJo = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ABAIKAN = 'abaikan';
  const TOLERANSI_BARIS = 2;
  const PITA_HEADER = 8;
  const JARAK_BARIS_ITEM = 8;
  const RASIO_LEBAR_HURUF = 0.5;
  const BATAS_MUNDUR_HARI = 60;

  const ATURAN_PROSES = [
    [/\bFLEXO/, 'Flexo'],
    [/\bWOVEN/, 'Woven'],
    [/\bSCREEN/, 'Screen'],
    [/\bDTF\b/, 'DTF'],
    [/\bHANG\s*TAG/, 'Hang Tag'],
    [/\bSLIT/, 'Slitting'],
    [/\bHOT\s*CUT/, 'Hot Cut'],
    [/\bLASER/, 'Laser'],
    [/\bQC\b/, 'QC'],
    [/\bPACK|\bGUDANG|\bKIRIM/, ABAIKAN],
  ];

  const BULAN = {
    JAN: 1, FEB: 2, MAR: 3, APR: 4, MEI: 5, MAY: 5, JUN: 6, JUL: 7,
    AGU: 8, AGS: 8, AUG: 8, SEP: 9, OKT: 10, OCT: 10, NOV: 11, DES: 12, DEC: 12,
  };

  // ------------------------------------------------------------ angka & tanggal

  /** Bilangan bulat format Indonesia: "10.588PCS" -> 10588. */
  function angka(teks) {
    const m = /^\s*(\d{1,3}(?:\.\d{3})+|\d+)/.exec(String(teks || ''));
    return m ? Number(m[1].replace(/\./g, '')) : null;
  }

  /** Desimal format Indonesia: "2.289,1256" -> 2289.1256. */
  function desimal(teks) {
    const m = /^\s*([\d.]+(?:,\d+)?)/.exec(String(teks || ''));
    return m ? Number(m[1].replace(/\./g, '').replace(',', '.')) : null;
  }

  const pad = (n) => String(n).padStart(2, '0');

  function keyTanggal(tahun, bulan, hari) {
    const d = new Date(Date.UTC(tahun, bulan - 1, hari));
    if (d.getUTCFullYear() !== tahun || d.getUTCMonth() !== bulan - 1 || d.getUTCDate() !== hari) return null;
    return `${tahun}-${pad(bulan)}-${pad(hari)}`;
  }

  /** "17/12/2026" -> "2026-12-17". */
  function tanggalDmy(teks) {
    const m = /(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(String(teks || ''));
    return m ? keyTanggal(Number(m[3]), Number(m[2]), Number(m[1])) : null;
  }

  /**
   * Tanggal kirim dari keterangan, mis. "URGENT KIRIM 24 DES" atau "KIRIM TGL 05/01/2027".
   * Tanpa tahun: dipakai tahun tanggal acuan, atau tahun berikutnya bila sudah lewat jauh.
   */
  function tanggalKirimDariCatatan(catatan, tglAcuan) {
    const teks = String(catatan || '').toUpperCase();
    const kunci = /\b(KIRIM|DELIVERY|DEADLINE)\b/.exec(teks);
    if (!kunci) return null;
    const sesudah = teks.slice(kunci.index);
    const lengkap = tanggalDmy(sesudah);
    if (lengkap) return lengkap;
    const m = [...sesudah.matchAll(/(\d{1,2})\s*([A-Z]{3})[A-Z]*/g)].find((x) => BULAN[x[2]]);
    if (!m || !/^\d{4}-\d{2}-\d{2}$/.test(tglAcuan || '')) return null;
    const tahunAcuan = Number(tglAcuan.slice(0, 4));
    const kandidat = keyTanggal(tahunAcuan, BULAN[m[2]], Number(m[1]));
    if (!kandidat) return null;
    const mundurHari = (Date.parse(tglAcuan) - Date.parse(kandidat)) / 86400000;
    return mundurHari > BATAS_MUNDUR_HARI ? keyTanggal(tahunAcuan + 1, BULAN[m[2]], Number(m[1])) : kandidat;
  }

  // ------------------------------------------------------------------ proses

  /** Nama proses dari satu segmen spec ("FLEXO PRINT CYLINDER 52" -> "Flexo"). */
  function petaProses(segmen) {
    const teks = String(segmen || '').toUpperCase();
    const cocok = ATURAN_PROSES.find(([pola]) => pola.test(teks));
    return cocok ? cocok[1] : null;
  }

  /** "FLEXO ... >> HOTCUT >> QC >> PACK" -> langkah dengan mesin pertama untuk tiap proses. */
  function alurDariSpec(spec, mesin) {
    const peringatan = [];
    const langkah = [];
    String(spec || '').split('>>').map((s) => s.trim()).filter(Boolean).forEach((segmen) => {
      const proses = petaProses(segmen);
      if (proses === ABAIKAN) return;
      const m = proses && mesin.find((x) => x.proses === proses);
      if (!m) {
        peringatan.push(`Proses "${segmen}" tidak dikenal, dilewati. Tambahkan manual bila perlu.`);
        return;
      }
      langkah.push({ proses, mesinId: m.id });
    });
    if (!langkah.length || langkah[langkah.length - 1].proses !== 'QC') {
      const qc = mesin.find((x) => x.proses === 'QC');
      if (qc) langkah.push({ proses: 'QC', mesinId: qc.id });
      peringatan.push('Alur di PDF tidak diakhiri QC, jadi QC ditambahkan otomatis.');
    }
    return { langkah, peringatan };
  }

  // ------------------------------------------------------------- tata letak

  const rapikan = (teks) => teks.replace(/\s+/g, ' ').trim();

  /** Gabungkan potongan teks yang satu blok & satu garis menjadi "run". */
  function susunRun(halaman) {
    const runs = [];
    halaman.item.forEach((it) => {
      const akhir = runs[runs.length - 1];
      if (akhir && akhir.blok === it.blok && Math.abs(akhir.y - it.y) < 0.5) {
        akhir.mentah += it.teks;
      } else {
        runs.push({ mentah: it.teks, x: it.x, y: it.y, ukuran: it.ukuran, blok: it.blok });
      }
    });
    return runs
      .map((r) => ({ teks: rapikan(r.mentah), x: r.x, y: r.y, ukuran: r.ukuran }))
      .filter((r) => r.teks)
      .map((r) => ({ ...r, kanan: r.x + r.teks.length * r.ukuran * RASIO_LEBAR_HURUF }));
  }

  const cari = (runs, pola) => runs.find((r) => pola.test(r.teks)) || null;

  /** Kelompokkan run menjadi baris (urut atas-bawah), tiap baris digabung kiri-kanan. */
  function jadiBaris(runs) {
    const urut = [...runs].sort((a, b) => a.y - b.y || a.x - b.x);
    const baris = [];
    urut.forEach((r) => {
      const akhir = baris[baris.length - 1];
      if (akhir && Math.abs(akhir.y - r.y) <= TOLERANSI_BARIS) akhir.runs.push(r);
      else baris.push({ y: r.y, runs: [r] });
    });
    return baris.map((b) => ({ y: b.y, teks: rapikan([...b.runs].sort((p, q) => p.x - q.x).map((r) => r.teks).join(' ')) }));
  }

  /** Kolom header yang paling bertumpuk mendatar dengan run (cadangan: tengah terdekat). */
  function kolomUntuk(run, kolom) {
    const tumpuk = (k) => Math.min(run.kanan, k.kanan) - Math.max(run.x, k.x);
    const tengah = (r) => (r.x + r.kanan) / 2;
    const terbaik = [...kolom].sort((a, b) => tumpuk(b) - tumpuk(a))[0];
    if (terbaik && tumpuk(terbaik) > 0) return terbaik.nama;
    const dekat = [...kolom].sort((a, b) => Math.abs(tengah(a) - tengah(run)) - Math.abs(tengah(b) - tengah(run)))[0];
    return dekat ? dekat.nama : null;
  }

  function headerTabel(runs, jangkar, definisi) {
    const pita = runs.filter((r) => Math.abs(r.y - jangkar.y) <= PITA_HEADER);
    return definisi
      .map(([nama, pola]) => {
        const r = pita.find((x) => pola.test(x.teks));
        return r ? { nama, x: r.x, kanan: r.kanan } : null;
      })
      .filter(Boolean);
  }

  // ------------------------------------------------------------ bagian JO

  function bacaKepala(runs, judul) {
    const barisBawahJudul = runs.filter((r) => r.y > judul.y + 5 && r.y < judul.y + 20 && r.ukuran <= judul.ukuran * 0.6);
    const teks = jadiBaris(barisBawahJudul).map((b) => b.teks).join(' ');
    const [customer, ...sisa] = teks.split(/\s+\/\s+/);
    const besar = runs.filter((r) => r !== judul && r.y < judul.y + 15).sort((a, b) => b.ukuran - a.ukuran)[0];
    return {
      customer: customer || '',
      noPo: sisa.join(' / '),
      noSo: besar && besar.ukuran > judul.ukuran * 0.6 ? besar.teks : '',
    };
  }

  function bacaTanggal(runs) {
    const ttd = cari(runs, /\bTGL\b/);
    const padaTtd = ttd ? runs.filter((r) => Math.abs(r.y - ttd.y) <= TOLERANSI_BARIS) : [];
    const tglJo = padaTtd.map((r) => tanggalDmy(r.teks)).find(Boolean) || null;
    const kepala = cari(runs, /selesai produksi/i);
    const bawah = kepala
      ? runs.filter((r) => r.y > kepala.y && r.y < kepala.y + 45 && tanggalDmy(r.teks)).sort((a, b) => a.y - b.y)[0]
      : null;
    return { tglJo, tglSelesaiProduksi: bawah ? tanggalDmy(bawah.teks) : null };
  }

  function bacaCatatan(runs) {
    const kepala = cari(runs, /^KET\.? TAMBAHAN/i);
    if (!kepala) return '';
    const isi = runs.filter((r) => r !== kepala && r.y > kepala.y + 2 && r.y < kepala.y + 45 && r.x >= kepala.x - 5 && r.x < kepala.x + 180);
    const dalamTag = cari(runs, /^KET\.? TAMBAHAN:?\s*\S/i) === kepala ? kepala.teks.replace(/^KET\.? TAMBAHAN:?\s*/i, '') : '';
    return rapikan([dalamTag, ...jadiBaris(isi).map((b) => b.teks)].join(' '));
  }

  function bacaItem(runs, kepalaItem, batasBawah) {
    const kolom = headerTabel(runs, kepalaItem, [
      ['kode', /^Item Code$/i], ['nama', /^Nama Barang/i], ['remark', /^Remark$/i], ['lokasi', /^Lokasi/i],
      ['qtySo', /^Qty\.?\s*SO$/i], ['qtyProduksi', /^Qty\.?\s*Produksi$/i], ['qtyBom', /^Qty\.?\s*BOM$/i], ['kodeFile', /^Kode File$/i],
    ]);
    const isi = runs.filter((r) => r.y > kepalaItem.y + PITA_HEADER + 2 && r.y < batasBawah);
    const perKolom = (nama) => isi.filter((r) => kolomUntuk(r, kolom) === nama);
    const qtyProduksi = perKolom('qtyProduksi').sort((a, b) => a.y - b.y)[0];
    const yBaris = qtyProduksi ? qtyProduksi.y : (isi[0] || kepalaItem).y;
    const barisNama = jadiBaris(perKolom('nama'));
    const nama = barisNama.filter((b) => Math.abs(b.y - yBaris) <= JARAK_BARIS_ITEM);
    const lain = barisNama.filter((b) => Math.abs(b.y - yBaris) > JARAK_BARIS_ITEM);
    const polaUkuran = /^\d+(?:[.,]\d+)?\s*[Xx]\s*\d+(?:[.,]\d+)?(?:\s*MM)?$/i;
    const pertama = (namaKolom) => (perKolom(namaKolom).sort((a, b) => a.y - b.y)[0] || { teks: '' }).teks;
    return {
      kodeItem: pertama('kode'),
      item: nama.map((b) => b.teks).join(' '),
      spec: lain.filter((b) => !polaUkuran.test(b.teks)).map((b) => b.teks).join(' '),
      ukuran: (lain.find((b) => polaUkuran.test(b.teks)) || { teks: '' }).teks,
      qtySo: angka(pertama('qtySo')),
      qty: qtyProduksi ? angka(qtyProduksi.teks) : null,
    };
  }

  function bacaMaterial(runs, kepala, batasBawah) {
    const kolom = headerTabel(runs, kepala, [
      ['kode', /^Kode Barang$/i], ['nama', /^Nama Barang$/i], ['jumlah', /^Jumlah/i], ['satuan', /^Satuan$/i],
    ]);
    const isi = runs.filter((r) => r.y > kepala.y + PITA_HEADER + 2 && r.y < batasBawah);
    const baris = isi.filter((r) => kolomUntuk(r, kolom) === 'kode').sort((a, b) => a.y - b.y);
    const anggotaPer = new Map(baris.map((b) => [b, []]));
    isi.forEach((r) => {
      if (anggotaPer.has(r) || !baris.length) return;
      const dekat = baris.reduce((p, b) => (Math.abs(b.y - r.y) < Math.abs(p.y - r.y) ? b : p));
      anggotaPer.get(dekat).push(r);
    });
    return baris.map((b) => {
      const anggota = anggotaPer.get(b);
      const teksKolom = (nama) => jadiBaris(anggota.filter((r) => kolomUntuk(r, kolom) === nama)).map((x) => x.teks).join(' ');
      return { kode: b.teks, nama: teksKolom('nama'), jumlah: desimal(teksKolom('jumlah')), satuan: teksKolom('satuan') };
    });
  }

  // ------------------------------------------------------------------ utama

  /**
   * @param {Array<{item: Array}>} halaman hasil PdfTeks.ekstrakTeks
   * @param {Array<{id: string, proses: string}>} mesin daftar mesin
   * @returns {{ data: object, peringatan: string[] }}
   */
  function bacaJo(halaman, mesin) {
    const runs = susunRun((halaman && halaman[0]) || { item: [] });
    const judul = cari(runs, /^JOB ORDER$/i);
    if (!judul) throw new Error('PDF ini bukan Job Order (judul "JOB ORDER" tidak ditemukan).');

    const kepala = bacaKepala(runs, judul);
    const tanggal = bacaTanggal(runs);
    const catatan = bacaCatatan(runs);
    const kepalaItem = cari(runs, /^Item Code$/i);
    const kepalaMaterial = cari(runs, /^Kode Barang$/i);
    const grandTotal = kepalaMaterial ? runs.filter((r) => r.y > kepalaMaterial.y && /^Grand Total$/i.test(r.teks)).sort((a, b) => a.y - b.y)[0] : null;
    const item = kepalaItem
      ? bacaItem(runs, kepalaItem, kepalaMaterial ? kepalaMaterial.y - 15 : Infinity)
      : { kodeItem: '', item: '', spec: '', ukuran: '', qtySo: null, qty: null };
    const material = kepalaMaterial ? bacaMaterial(runs, kepalaMaterial, grandTotal ? grandTotal.y - 3 : Infinity) : [];
    const alur = alurDariSpec(item.spec, mesin);
    const noJo = (cari(runs, /^JO\d{8,}$/) || { teks: '' }).teks;
    const tglKirim = tanggalKirimDariCatatan(catatan, tanggal.tglJo || tanggal.tglSelesaiProduksi);
    const pentingSales = /\b(URGENT|PENTING|SEGERA)\b/i.test(catatan);

    const peringatan = [...alur.peringatan];
    const jumlahItem = Number((/\((\d+)\s*item/i.exec(runs.map((r) => r.teks).join(' ')) || [])[1] || 1);
    if (jumlahItem > 1) peringatan.push(`PDF berisi ${jumlahItem} item; hanya item pertama yang dibaca.`);
    if (!tglKirim) peringatan.push('Tanggal kirim tidak ditemukan di keterangan. Isi manual.');
    if (pentingSales) peringatan.push('Ditandai penting karena keterangan memuat kata URGENT/PENTING. Periksa lagi.');
    [['noJo', 'No. JO'], ['customer', 'Customer'], ['item', 'Nama barang'], ['qty', 'Qty produksi']]
      .filter(([k]) => !({ noJo, ...kepala, ...item })[k])
      .forEach(([, label]) => peringatan.push(`${label} tidak terbaca dari PDF. Isi manual.`));

    return {
      data: {
        noJo,
        noSo: kepala.noSo,
        noPo: kepala.noPo,
        customer: kepala.customer,
        ...item,
        tglJo: tanggal.tglJo,
        tglSelesaiProduksi: tanggal.tglSelesaiProduksi,
        tglKirim,
        catatan,
        pentingSales,
        langkah: alur.langkah,
        material,
        kesiapan: { material: false, plat: false, sampel: false },
      },
      peringatan,
    };
  }

  return { ABAIKAN, angka, desimal, tanggalDmy, tanggalKirimDariCatatan, petaProses, alurDariSpec, bacaJo };
});
