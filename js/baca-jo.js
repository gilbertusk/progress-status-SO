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
  const TINGGI_KEPALA_JO = 30;
  const MAKS_PANJANG_DAFTAR_UKURAN = 60;
  const RASIO_LEBAR_HURUF = 0.5;
  const BATAS_MUNDUR_HARI = 60;

  const ATURAN_PROSES = [
    [/^PLAT|\bFILM\b/, 'Plat'],
    [/\bFLEXO/, 'Flexo'],
    [/\bWOVEN/, 'Woven'],
    [/\bSCREEN/, 'Screen'],
    [/\bDTF\b/, 'DTF'],
    [/\bHANG\s*TAG/, 'Hang Tag'],
    [/\bSLIT/, 'Slitting'],
    [/\bHOT\s*CUT/, 'Hot Cut'],
    [/\bLASER/, 'Laser'],
    [/\bCENT(?:RE|ER)\s*FOLD/, 'Centre Fold'],
    [/\bULTRA\s*SONIC/, 'Ultra Sonic'],
    [/\bQC\b/, 'QC'],
    [/\bPACK|\bGUDANG|\bKIRIM/, ABAIKAN],
  ];

  /** Proses cetak yang butuh plat/film: area Plat ditambahkan di awal rute. */
  const PROSES_BUTUH_PLAT = new Set(['Flexo', 'Screen']);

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

  /** "FLEXO ... >> HOTCUT >> QC >> PACK" -> rute proses. PDF tidak menulis Plat, jadi ditambahkan bila perlu. */
  function alurDariSpec(spec, daftarProses) {
    const dikenal = new Set(daftarProses.map((p) => p.nama));
    const segmen = String(spec || '').split('>>').map((s) => s.trim()).filter(Boolean)
      .map((asal) => ({ asal, proses: petaProses(asal) }))
      .filter((s) => s.proses !== ABAIKAN);
    const asing = segmen.filter((s) => !dikenal.has(s.proses));
    const rute = segmen.filter((s) => dikenal.has(s.proses)).map((s) => s.proses);
    const perluPlat = rute.some((p) => PROSES_BUTUH_PLAT.has(p)) && !rute.includes('Plat');
    const perluQc = rute[rute.length - 1] !== 'QC';
    return {
      langkah: [...(perluPlat ? ['Plat'] : []), ...rute, ...(perluQc ? ['QC'] : [])].map((proses) => ({ proses })),
      peringatan: [
        ...asing.map((s) => `Proses "${s.asal}" tidak dikenal, dilewati. Tambahkan manual bila perlu.`),
        ...(perluPlat ? ['Area Plat ditambahkan di awal rute. Hapus dan centang Plat/film bila plat lama masih dipakai.'] : []),
        ...(perluQc ? ['Rute di PDF tidak diakhiri QC, jadi QC ditambahkan otomatis.'] : []),
      ],
    };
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
    const barisBawahJudul = runs.filter((r) => r.y > judul.y + 5 && r.y < judul.y + TINGGI_KEPALA_JO && r.ukuran <= judul.ukuran * 0.6);
    // Nomor PO yang terpotong di tanda "-" disambung tanpa spasi.
    const teks = jadiBaris(barisBawahJudul).map((b) => b.teks).join(' ').replace(/(\S-) (?=\S)/g, '$1');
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

  const KOLOM_ITEM = [
    ['kode', /^Item Code$/i], ['nama', /^Nama Barang/i], ['remark', /^Remark$/i], ['lokasi', /^Lokasi/i],
    ['qtySo', /^Qty\.?\s*SO$/i], ['qtyProduksi', /^Qty\.?\s*Produksi$/i], ['qtyBom', /^Qty\.?\s*BOM$/i], ['kodeFile', /^Kode File$/i],
  ];
  const POLA_UKURAN = /^\d+(?:[.,]\d+)?\s*[Xx]\s*\d+(?:[.,]\d+)?(?:\s*MM)?$/i;

  /** Satu baris item (satu ukuran). Nama barang ditulis simetris terhadap kode item; spec ada di bawahnya. */
  function bacaItem(runs, kolom, yAtas, yBawah) {
    const isi = runs.filter((r) => r.y > yAtas && r.y < yBawah);
    const perKolom = (nama) => isi.filter((r) => kolomUntuk(r, kolom) === nama).sort((a, b) => a.y - b.y);
    const pertama = (nama) => (perKolom(nama)[0] || { teks: '' }).teks;
    const barisNama = jadiBaris(perKolom('nama'));
    const yKode = (perKolom('kode')[0] || barisNama[0] || { y: 0 }).y;
    const batasNama = barisNama.length ? 2 * yKode - barisNama[0].y + 2 * TOLERANSI_BARIS : 0;
    const lain = barisNama.filter((b) => b.y > batasNama);
    return {
      kode: pertama('kode'),
      nama: barisNama.filter((b) => b.y <= batasNama).map((b) => b.teks).join(' '),
      spec: lain.filter((b) => !POLA_UKURAN.test(b.teks)).map((b) => b.teks).join(' '),
      ukuran: (lain.find((b) => POLA_UKURAN.test(b.teks)) || { teks: '' }).teks,
      qtySo: angka(pertama('qtySo')),
      qtyProduksi: angka(pertama('qtyProduksi')),
    };
  }

  const urutY = (runs, pola) => runs.filter((r) => pola.test(r.teks)).sort((a, b) => a.y - b.y);

  /** Tiap item diikuti tabel materialnya sendiri: item, "Kode Barang", material, "Grand Total", item berikutnya. */
  function bacaSemuaItem(runs) {
    const kepalaItem = cari(runs, /^Item Code$/i);
    if (!kepalaItem) return { daftarItem: [], material: [] };
    const kolom = headerTabel(runs, kepalaItem, KOLOM_ITEM);
    const yMulai = kepalaItem.y + PITA_HEADER + 2;
    const kepalaMaterial = urutY(runs, /^Kode Barang$/i).filter((r) => r.y > yMulai);
    const total = urutY(runs, /^Grand Total$/i);
    if (!kepalaMaterial.length) return { daftarItem: [bacaItem(runs, kolom, yMulai, Infinity)], material: [] };
    let yAtas = yMulai;
    const bagian = kepalaMaterial.map((k, i) => {
      const batas = kepalaMaterial[i + 1] ? kepalaMaterial[i + 1].y : Infinity;
      const akhir = total.find((r) => r.y > k.y && r.y < batas);
      const hasil = {
        item: bacaItem(runs, kolom, yAtas, k.y - 15),
        material: bacaMaterial(runs, k, akhir ? akhir.y - 3 : batas),
      };
      yAtas = (akhir || k).y + 3;
      return hasil;
    });
    return { daftarItem: bagian.map((b) => b.item), material: gabungMaterial(bagian.flatMap((b) => b.material)) };
  }

  /** Material yang sama dari beberapa ukuran dijumlahkan. */
  function gabungMaterial(daftar) {
    const per = new Map();
    daftar.forEach((m) => {
      const kunci = `${m.kode}|${m.satuan}`;
      const ada = per.get(kunci);
      const jumlah = ada && ada.jumlah !== null && m.jumlah !== null ? Math.round((ada.jumlah + m.jumlah) * 1e4) / 1e4 : m.jumlah;
      per.set(kunci, ada ? { ...ada, jumlah: jumlah === null ? ada.jumlah : jumlah } : m);
    });
    return [...per.values()];
  }

  /** "LABEL A S", "LABEL A M" -> "LABEL A (S, M)". */
  function namaGabungan(daftarItem) {
    const nama = daftarItem.map((i) => i.nama);
    if (nama.length < 2) return nama[0] || '';
    const kata = nama.map((n) => n.split(' '));
    let sama = 0;
    while (kata.every((k) => sama < k.length - 1 && k[sama] === kata[0][sama])) sama += 1;
    const beda = kata.map((k) => k.slice(sama).join(' ')).join(', ');
    if (!sama) return `${nama[0]} (+${nama.length - 1} item lain)`;
    return `${kata[0].slice(0, sama).join(' ')} (${beda.length <= MAKS_PANJANG_DAFTAR_UKURAN ? beda : `${nama.length} item`})`;
  }

  /** Baris "Grand Total (n item(s))" di akhir JO: dipakai memeriksa bahwa semua item terbaca. */
  function bacaGrandTotal(runs) {
    const total = cari(runs, /^Grand Total \(\d+\s*item/i);
    if (!total) return { jumlahItem: null, qtyPo: null };
    const kepala = runs.find((r) => /^Qty\.?\s*PO$/i.test(r.teks) && Math.abs(r.y - total.y) < 25);
    const nilai = kepala
      ? runs.filter((r) => r.y > kepala.y + 5 && r.y < kepala.y + 40 && Math.abs(r.x - kepala.x) < 25 && angka(r.teks) !== null)[0]
      : null;
    return { jumlahItem: Number(/\((\d+)/.exec(total.teks)[1]), qtyPo: nilai ? angka(nilai.teks) : null };
  }

  const jumlahkan = (daftar) => (daftar.length && daftar.every((n) => n !== null) ? daftar.reduce((a, b) => a + b, 0) : null);
  const unik = (daftar) => [...new Set(daftar.filter(Boolean))];

  /** Satu JO = satu QR = satu rute, walau berisi beberapa ukuran; qty JO adalah jumlah semua ukuran. */
  function ringkasItem(daftarItem) {
    const rincian = daftarItem.map((i) => ({ kode: i.kode, nama: i.nama, ukuran: i.ukuran, qty: i.qtyProduksi === null ? i.qtySo : i.qtyProduksi }));
    return {
      kodeItem: unik(daftarItem.map((i) => i.kode)).join(', '),
      item: namaGabungan(daftarItem),
      spec: (daftarItem[0] || { spec: '' }).spec,
      ukuran: unik(daftarItem.map((i) => i.ukuran)).join(', '),
      qtySo: jumlahkan(daftarItem.map((i) => i.qtySo)),
      qty: jumlahkan(rincian.map((r) => r.qty)),
      rincian,
    };
  }

  const ribuan = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, '.');

  function periksaItem(daftarItem, item, total) {
    const pesan = [];
    if (total.jumlahItem !== null && total.jumlahItem !== daftarItem.length) {
      pesan.push(`${daftarItem.length} item terbaca, tetapi Grand Total menulis ${total.jumlahItem} item. Periksa rincian dan qty.`);
    }
    if (total.qtyPo !== null && item.qtySo !== null && total.qtyPo !== item.qtySo) {
      pesan.push(`Jumlah Qty SO terbaca ${ribuan(item.qtySo)}, tidak cocok dengan Grand Total ${ribuan(total.qtyPo)}. Periksa qty.`);
    }
    if (daftarItem.some((i) => i.qtyProduksi === null && i.qtySo !== null)) pesan.push('Kolom Qty Produksi kosong, jadi dipakai Qty SO.');
    if (unik(daftarItem.map((i) => i.spec)).length > 1) pesan.push('Rute antar item berbeda. Yang dipakai rute item pertama; periksa sebelum menyimpan.');
    return pesan;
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
   * @param {Array<{nama: string}>} daftarProses proses yang dikenal
   * @returns {{ data: object, peringatan: string[] }}
   */
  function bacaJo(halaman, daftarProses) {
    // Halaman disambung ke bawah; kolom tabel di halaman berikutnya sejajar dengan halaman pertama.
    let geser = 0;
    const runs = (halaman || []).flatMap((hal) => {
      const hasil = susunRun(hal).map((r) => ({ ...r, y: r.y + geser }));
      geser += hal.tinggi;
      return hasil;
    });
    const judul = cari(runs, /^JOB ORDER$/i);
    if (!judul && cari(runs, /^SURAT JALAN/i)) throw new Error('Ini Surat Jalan, bukan Job Order. Unggah PDF JO.');
    if (!judul) throw new Error('PDF ini bukan Job Order (judul "JOB ORDER" tidak ditemukan).');

    const kepala = bacaKepala(runs, judul);
    const tanggal = bacaTanggal(runs);
    const catatan = bacaCatatan(runs);
    const { daftarItem, material } = bacaSemuaItem(runs);
    const item = ringkasItem(daftarItem);
    const alur = alurDariSpec(item.spec, daftarProses);
    const noJo = (cari(runs, /^JO\d{8,}$/) || { teks: '' }).teks;
    const tglDiCatatan = tanggalKirimDariCatatan(catatan, tanggal.tglJo || tanggal.tglSelesaiProduksi);
    const tglKirim = tglDiCatatan || tanggal.tglSelesaiProduksi;
    const pentingSales = /\b(URGENT|PENTING|SEGERA)\b/i.test(catatan);

    const peringatan = [...alur.peringatan];
    peringatan.push(...periksaItem(daftarItem, item, bacaGrandTotal(runs)));
    if (!tglKirim) peringatan.push('Tanggal kirim tidak ditemukan. Isi manual.');
    else if (!tglDiCatatan) peringatan.push('Tanggal kirim tidak ada di keterangan, jadi dipakai Tanggal selesai produksi. Ubah bila berbeda.');
    if (/^KANTOR$/i.test(kepala.customer)) peringatan.push('Customer tertulis "KANTOR". Periksa apakah ini customer yang sebenarnya.');
    if (pentingSales) peringatan.push('Ditandai penting karena keterangan memuat kata URGENT/PENTING. Periksa lagi.');
    [['noJo', 'No. JO'], ['customer', 'Customer'], ['item', 'Nama barang'], ['qty', 'Qty']]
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
