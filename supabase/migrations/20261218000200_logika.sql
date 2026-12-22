-- =====================================================================
-- Logika bisnis di server (padanan js/domain.js).
-- Semua perubahan data lewat fungsi di bawah ini (RPC Supabase):
--   buat_jo, atur_kesiapan, atur_penting, scan_jo
-- Fungsi "security definer" berjalan sebagai pemilik tabel, tetapi
-- selalu memeriksa peran pemanggil lebih dulu (wajib_peran).
-- =====================================================================

-- ------------------------------------------------------------ bantuan

create or replace function hari_ini() returns date
language sql stable set search_path = public, pg_temp as $$
  select (now() at time zone (select zona_waktu from pengaturan where id = 1))::date
$$;

create or replace function peran_saya() returns peran_pengguna
language sql stable security definer set search_path = public, pg_temp as $$
  select peran from profil where id = auth.uid() and aktif
$$;

/** Hentikan bila peran pemanggil tidak termasuk daftar. Mengembalikan id pengguna. */
create or replace function wajib_peran(variadic daftar peran_pengguna[]) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_peran peran_pengguna := peran_saya();
begin
  if v_peran is null then
    raise exception 'Akun belum terdaftar atau tidak aktif.' using errcode = '42501';
  end if;
  if not (v_peran = any (daftar)) then
    raise exception 'Peran % tidak boleh melakukan ini.', v_peran using errcode = '42501';
  end if;
  return auth.uid();
end
$$;

create or replace function teks_bersih(v text, batas int default 500) returns text
language sql immutable as $$
  select nullif(left(trim(v), batas), '')
$$;

-- ------------------------------------------------------------ input JO

/**
 * Admin PPIC menyimpan JO baru beserta rutenya (dan data PDF bila ada) dalam satu transaksi.
 * p: { no_jo, no_so, customer, item, qty, tgl_kirim, penting_sales,
 *      siap_material, siap_plat, siap_sampel,
 *      rute: ["Plat", "Flexo", "QC"], dokumen?: {no_po, kode_item, ukuran, spec, catatan, tgl_jo,
 *      nama_file, file_pdf, material: [{kode, nama, jumlah, satuan}]} }
 * Langkah Gudang ditambahkan otomatis di akhir rute; kode QR dibuat server.
 */
create or replace function buat_jo(p jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := wajib_peran('admin_ppic', 'master');
  v_no text := upper(trim(p ->> 'no_jo'));
  v_rute text[];
  v_kode text;
  v_dok jsonb := coalesce(p -> 'dokumen', '{}'::jsonb);
  v_qty int;
  v_tgl date;
begin
  if coalesce(v_no, '') = '' then raise exception 'No. JO wajib diisi.'; end if;
  if exists (select 1 from jo where no_jo = v_no) then raise exception '% sudah ada.', v_no; end if;
  if teks_bersih(p ->> 'no_so') is null then raise exception 'No. SO wajib diisi.'; end if;
  if teks_bersih(p ->> 'customer') is null then raise exception 'Customer wajib diisi.'; end if;
  if teks_bersih(p ->> 'item') is null then raise exception 'Item wajib diisi.'; end if;
  if coalesce(p ->> 'qty', '') !~ '^[0-9]{1,9}$' or (p ->> 'qty')::int = 0 then
    raise exception 'Qty harus angka bulat lebih dari 0.';
  end if;
  v_qty := (p ->> 'qty')::int;
  if coalesce(p ->> 'tgl_kirim', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Tanggal kirim wajib diisi.'; end if;
  v_tgl := (p ->> 'tgl_kirim')::date;
  if v_tgl < hari_ini() then raise exception 'Tanggal kirim sudah lewat.'; end if;

  if jsonb_typeof(p -> 'rute') is distinct from 'array' or jsonb_array_length(p -> 'rute') = 0 then
    raise exception 'Rute minimal satu proses.';
  end if;
  if jsonb_array_length(p -> 'rute') > 30 then raise exception 'Rute maksimal 30 proses.'; end if;
  v_rute := array(select r.nama from jsonb_array_elements_text(p -> 'rute') with ordinality as r(nama, ord) order by r.ord);
  if teks_bersih(v_dok ->> 'file_pdf') is not null
     and ((v_dok ->> 'file_pdf') !~ '^[0-9]{4}/[A-Za-z0-9._-]+\.pdf$' or (v_dok ->> 'file_pdf') ~ '\.\.') then
    raise exception 'Format path file PDF tidak valid.';
  end if;
  if exists (select 1 from unnest(v_rute) r(nama) where not exists (select 1 from proses where nama = r.nama)) then
    raise exception 'Rute memuat proses yang tidak dikenal.';
  end if;
  if exists (select 1 from unnest(v_rute) r(nama) join proses using (nama) where tahap = 'gudang') then
    raise exception 'Gudang ditambahkan otomatis di akhir rute.';
  end if;
  if exists (select 1 from unnest(v_rute) with ordinality r(nama, ord) join proses using (nama) where tahap = 'plat' and ord > 1) then
    raise exception 'Plat hanya boleh di awal rute.';
  end if;
  if (select tahap from proses where nama = v_rute[cardinality(v_rute)]) <> 'qc' then
    raise exception 'Rute harus diakhiri QC.';
  end if;

  loop
    v_kode := kode_qr_acak();
    exit when not exists (select 1 from jo where kode_qr = v_kode);
  end loop;

  insert into jo (
    no_jo, kode_qr, no_so, customer, item, qty, tgl_kirim, penting_sales,
    siap_material, siap_plat, siap_sampel,
    no_po, kode_item, ukuran, spec, catatan, tgl_jo, nama_file_pdf, file_pdf, dibuat_oleh
  ) values (
    v_no, v_kode, teks_bersih(p ->> 'no_so', 100), teks_bersih(p ->> 'customer', 200), teks_bersih(p ->> 'item', 300),
    v_qty, v_tgl, coalesce((p ->> 'penting_sales')::boolean, false),
    coalesce((p ->> 'siap_material')::boolean, false),
    coalesce((p ->> 'siap_plat')::boolean, false),
    coalesce((p ->> 'siap_sampel')::boolean, false),
    teks_bersih(v_dok ->> 'no_po', 100), teks_bersih(v_dok ->> 'kode_item', 100),
    teks_bersih(v_dok ->> 'ukuran', 100), teks_bersih(v_dok ->> 'spec'), teks_bersih(v_dok ->> 'catatan'),
    case when coalesce(v_dok ->> 'tgl_jo', '') ~ '^\d{4}-\d{2}-\d{2}$' then (v_dok ->> 'tgl_jo')::date end,
    teks_bersih(v_dok ->> 'nama_file', 200), teks_bersih(v_dok ->> 'file_pdf', 300), v_user
  );

  insert into langkah (no_jo, urut, proses)
  select v_no, r.ord, r.nama
  from unnest(v_rute || (select nama from proses where tahap = 'gudang' order by urut limit 1)) with ordinality as r(nama, ord);

  if jsonb_typeof(v_dok -> 'rincian') = 'array' then
    insert into jo_item (no_jo, urut, kode, nama, ukuran, qty)
    select v_no, e.ord, coalesce(teks_bersih(e.val ->> 'kode', 100), '-'),
           coalesce(teks_bersih(e.val ->> 'nama', 300), ''), coalesce(teks_bersih(e.val ->> 'ukuran', 100), ''),
           case when e.val ->> 'qty' ~ '^[0-9]{1,9}$' then (e.val ->> 'qty')::int end
    from jsonb_array_elements(v_dok -> 'rincian') with ordinality as e(val, ord)
    where e.ord <= 200;
  end if;

  if jsonb_typeof(v_dok -> 'material') = 'array' then
    insert into jo_material (no_jo, urut, kode, nama, jumlah, satuan)
    select v_no, e.ord, coalesce(teks_bersih(e.val ->> 'kode', 100), '-'),
           coalesce(teks_bersih(e.val ->> 'nama'), ''),
           case when jsonb_typeof(e.val -> 'jumlah') = 'number' then (e.val ->> 'jumlah')::numeric end,
           coalesce(teks_bersih(e.val ->> 'satuan', 50), '')
    from jsonb_array_elements(v_dok -> 'material') with ordinality as e(val, ord)
    where e.ord <= 200;
  end if;

  return v_no;
end
$$;

/** Centang kesiapan. Terkunci begitu JO mulai diproses. */
create or replace function atur_kesiapan(p_no_jo text, p_kunci text, p_nilai boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := wajib_peran('admin_ppic', 'master');
  v_no text := upper(trim(p_no_jo));
begin
  if p_kunci not in ('material', 'plat', 'sampel') then raise exception 'Kesiapan % tidak dikenal.', p_kunci; end if;
  if p_nilai is null then raise exception 'Nilai kesiapan wajib diisi.'; end if;
  perform 1 from jo where no_jo = v_no for update;
  if not found then raise exception 'JO % tidak ditemukan.', v_no; end if;
  if exists (select 1 from langkah where no_jo = v_no and status <> 'menunggu') then
    raise exception '% sudah mulai diproses. Kesiapan tidak bisa diubah lagi.', v_no;
  end if;
  update jo
     set siap_material = case when p_kunci = 'material' then p_nilai else siap_material end,
         siap_plat     = case when p_kunci = 'plat' then p_nilai else siap_plat end,
         siap_sampel   = case when p_kunci = 'sampel' then p_nilai else siap_sampel end
   where no_jo = v_no;
end
$$;

/** Keputusan PPIC soal "penting" (null = kembali ikut pengajuan Sales). */
create or replace function atur_penting(p_no_jo text, p_nilai boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := wajib_peran('ppic', 'master');
begin
  update jo set penting_ppic = p_nilai where no_jo = upper(trim(p_no_jo)) and terkirim_at is null;
  if not found then raise exception 'JO % tidak ditemukan atau sudah dikirim.', upper(trim(p_no_jo)); end if;
end
$$;

-- ------------------------------------------------------------ scan

/** Qty yang diterima langkah ini = hasil baik terakhir sebelumnya, atau qty JO. */
create or replace function qty_masuk(p_no_jo text, p_urut int) returns int
language sql stable set search_path = public, pg_temp as $$
  select coalesce(
    (select qty_baik from langkah where no_jo = p_no_jo and urut < p_urut and qty_baik is not null order by urut desc limit 1),
    (select qty from jo where no_jo = p_no_jo)
  )
$$;

/** Aturan sebelum aksi: peran, area sesuai rute, status, dan kesiapan. Melempar galat (P0001) bila ditolak. */
create or replace function periksa_scan(v_profil profil, v_jo jo, v_l langkah, v_tahap area_produksi, p_area area_produksi, p_aksi aksi_scan, p_urut int)
returns void
language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_kurang text;
begin
  if not (v_profil.peran = 'master' or (v_profil.peran = 'tl_area' and p_area = any (v_profil.area))) then
    raise exception 'Akun ini tidak berhak scan di area %.', p_area;
  end if;
  if v_jo.no_jo is null then raise exception 'JO dengan kode ini tidak ditemukan.'; end if;
  if v_jo.terkirim_at is not null then raise exception '% sudah dikirim.', v_jo.no_jo; end if;
  if v_tahap <> p_area then
    if v_l.status = 'dikerjakan' then
      raise exception '% masih dikerjakan di % dan belum di-scan SERAH. Barang tidak boleh pindah.', v_jo.no_jo, v_l.proses;
    end if;
    raise exception '% sekarang menunggu diterima di %, bukan di area ini.', v_jo.no_jo, v_l.proses;
  end if;
  if v_l.status = 'menunggu' then
    v_kurang := concat_ws(', ',
      case when not v_jo.siap_material then 'Material' end,
      case when not v_jo.siap_plat and v_tahap <> 'plat' then 'Plat/film' end,
      case when not v_jo.siap_sampel then 'Master sampel' end);
    if v_kurang <> '' then raise exception '% belum siap (kurang: %).', v_jo.no_jo, v_kurang; end if;
  end if;
  if p_aksi <> 'cek' and p_urut <> v_l.urut then
    raise exception '% sudah pindah langkah sejak layar ini dibuka. Scan ulang.', v_jo.no_jo;
  end if;
  if p_aksi <> 'cek' and (p_aksi = 'terima') <> (v_l.status = 'menunggu') then
    raise exception '% tidak berlaku: % berstatus %.', upper(p_aksi::text), v_jo.no_jo, upper(v_l.status::text);
  end if;
end
$$;

/** Ubah langkah sesuai aksi yang sudah lolos periksa_scan. */
create or replace function jalankan_scan(
  v_user uuid, v_l langkah, v_tahap area_produksi, p_aksi aksi_scan, p_mesin_ids text[], p_qty_baik int, p_qty_reject int
) returns langkah
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_mesin text[] := array(select id from mesin where proses = v_l.proses and aktif order by id);
  v_pilihan text[] := array(select distinct m from unnest(p_mesin_ids) m where m is not null order by m);
  v_masuk int;
  v_toleransi int := (select toleransi_qty_persen from pengaturan where id = 1);
begin
  if p_aksi = 'terima' then
    update langkah set status = 'dikerjakan', diterima_oleh = v_user, diterima_at = now(),
                       mesin_ids = case when cardinality(v_mesin) = 1 then v_mesin else '{}' end
     where no_jo = v_l.no_jo and urut = v_l.urut returning * into v_l;
    return v_l;
  end if;

  if p_aksi = 'mesin' then
    if cardinality(v_pilihan) = 0 or not (v_pilihan <@ v_mesin) then
      raise exception 'Pilih mesin untuk proses %.', v_l.proses;
    end if;
    update langkah set mesin_ids = v_pilihan where no_jo = v_l.no_jo and urut = v_l.urut returning * into v_l;
    return v_l;
  end if;

  -- serah
  if v_tahap = 'plat' then
    p_qty_baik := null;
    p_qty_reject := null;
    update jo set siap_plat = true where no_jo = v_l.no_jo;
  else
    if cardinality(v_mesin) > 0 and cardinality(v_l.mesin_ids) = 0 then
      raise exception 'Pilih mesin yang dipakai dulu sebelum SERAH.';
    end if;
    if p_qty_baik is null or p_qty_baik <= 0 then raise exception 'Qty baik harus angka bulat lebih dari 0.'; end if;
    if p_qty_reject is null or p_qty_reject < 0 then raise exception 'Reject harus angka bulat, minimal 0.'; end if;
    v_masuk := qty_masuk(v_l.no_jo, v_l.urut);
    if p_qty_baik::bigint + p_qty_reject > floor(v_masuk::numeric * (100 + v_toleransi) / 100) then
      raise exception 'Baik + reject (%) melebihi qty diterima % + toleransi %.',
        p_qty_baik::bigint + p_qty_reject, v_masuk, v_toleransi || '%';
    end if;
  end if;
  update langkah set status = 'selesai', diserahkan_oleh = v_user, selesai_at = now(),
                     qty_baik = p_qty_baik, qty_reject = p_qty_reject
   where no_jo = v_l.no_jo and urut = v_l.urut returning * into v_l;
  if v_tahap = 'gudang' then update jo set terkirim_at = now() where no_jo = v_l.no_jo; end if;
  return v_l;
end
$$;

/**
 * Satu scan TL area (padanan prosesScan di js/domain.js).
 * p_urut: nomor langkah yang dilihat TL. Wajib selain 'cek', supaya layar yang basi tidak mengubah langkah lain.
 * p_kode: kode QR atau No. JO. Penolakan TIDAK dilempar sebagai galat, supaya catatannya tidak ikut batal.
 * @returns { ok, pesan, duplikat }
 */
create or replace function scan_jo(
  p_kode text, p_area area_produksi, p_aksi aksi_scan, p_urut int default null,
  p_mesin_ids text[] default null, p_qty_baik int default null, p_qty_reject int default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_profil profil;
  v_jo jo;
  v_l langkah;
  v_tahap area_produksi;
  v_akhir scan_event;
  v_kode text := left(upper(trim(coalesce(p_kode, ''))), 40);
  v_jendela interval := make_interval(secs => (select detik_scan_ganda from pengaturan where id = 1));
  v_pesan text;
begin
  select * into v_profil from profil where id = auth.uid() and aktif;
  if not found then raise exception 'Akun belum terdaftar atau tidak aktif.' using errcode = '42501'; end if;
  if v_kode = '' or p_area is null or p_aksi is null then raise exception 'Kode, area, dan aksi wajib diisi.'; end if;
  if p_aksi <> 'cek' and p_urut is null then raise exception 'Nomor langkah wajib diisi.'; end if;

  -- Kunci baris JO: dua scan bersamaan untuk JO yang sama diproses bergantian.
  select * into v_jo from jo where kode_qr = v_kode for update;
  if not found then select * into v_jo from jo where no_jo = v_kode for update; end if;
  select * into v_l from langkah where no_jo = v_jo.no_jo and status <> 'selesai' order by urut limit 1;
  select tahap into v_tahap from proses where nama = v_l.proses;

  if p_aksi in ('terima', 'serah') and (v_profil.peran = 'master' or (v_profil.peran = 'tl_area' and p_area = any (v_profil.area))) then
    select * into v_akhir from scan_event
     where no_jo = v_jo.no_jo and not ditolak and aksi in ('terima', 'serah') order by id desc limit 1;
    if v_akhir.aksi = p_aksi and v_akhir.area = p_area and v_akhir.urut = p_urut and clock_timestamp() - v_akhir.at < v_jendela then
      return jsonb_build_object('ok', true, 'pesan', '', 'duplikat', true);
    end if;
  end if;

  begin
    perform periksa_scan(v_profil, v_jo, v_l, v_tahap, p_area, p_aksi, p_urut);
    if p_aksi = 'cek' then return jsonb_build_object('ok', true, 'pesan', '', 'duplikat', false); end if;
    v_l := jalankan_scan(v_profil.id, v_l, v_tahap, p_aksi, p_mesin_ids, p_qty_baik, p_qty_reject);
  exception when raise_exception then
    v_pesan := sqlerrm;   -- hanya penolakan aturan; galat lain tetap naik ke pemanggil
  end;

  if v_pesan is null then
    insert into scan_event (no_jo, kode, urut, proses, area, aksi, oleh, mesin_ids, qty_baik, qty_reject)
    values (v_jo.no_jo, v_kode, v_l.urut, v_l.proses, p_area, p_aksi, v_profil.id, v_l.mesin_ids, v_l.qty_baik, v_l.qty_reject);
  elsif not exists (
    select 1 from (select * from scan_event where oleh = v_profil.id order by id desc limit 20) e
    where e.ditolak and e.kode = v_kode and e.area = p_area and e.aksi = p_aksi and e.alasan = v_pesan
      and clock_timestamp() - e.at < v_jendela
  ) then
    insert into scan_event (no_jo, kode, urut, proses, area, aksi, oleh, ditolak, alasan)
    values (v_jo.no_jo, v_kode, v_l.urut, v_l.proses, p_area, p_aksi, v_profil.id, true, v_pesan);
  end if;
  return jsonb_build_object('ok', v_pesan is null, 'pesan', coalesce(v_pesan, ''), 'duplikat', false);
end
$$;
