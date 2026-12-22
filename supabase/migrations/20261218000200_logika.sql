-- =====================================================================
-- Logika bisnis di server (padanan js/domain.js).
-- Semua perubahan data lewat fungsi di bawah ini (RPC Supabase):
--   buat_jo, atur_kesiapan, atur_penting_tl, scan_aksi, ubah_urutan, tetapkan_jadwal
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

-- ------------------------------------------------------------ prioritas

/** P1 penting+mendesak, P2 penting, P3 mendesak, P4 lainnya. Penting = keputusan TL, atau pengajuan Sales. */
create or replace function prioritas_jo(j jo, p_hari date default hari_ini()) returns text
language sql stable set search_path = public, pg_temp as $$
  select case
           when penting and mendesak then 'P1'
           when penting then 'P2'
           when mendesak then 'P3'
           else 'P4'
         end
  from (
    select coalesce(j.penting_tl, j.penting_sales) as penting,
           (j.tgl_kirim - p_hari) <= (select ambang_mendesak_hari from pengaturan where id = 1) as mendesak
  ) x
$$;

-- ------------------------------------------------------------ antrean

/**
 * JO yang menunggu di mesin, sesuai urutan kerja (padanan susunAntrean).
 * Tanpa urutan tersimpan hari ini: otomatis (prioritas, tanggal kirim, No. JO).
 * Dengan urutan tersimpan: JO baru P1 (termasuk yang naik jadi P1 sesudahnya) menyela
 * tepat setelah P1 yang sudah di depan; JO baru lainnya masuk paling belakang.
 */
create or replace function antrean_mesin(p_mesin text, p_hari date default hari_ini())
returns table (posisi int, no_jo text, prioritas text)
language sql stable set search_path = public, pg_temp as $$
  with kandidat as (
    select j.no_jo, j.tgl_kirim, prioritas_jo(j, p_hari) as prio
    from jo j
    join lateral (
      select l.mesin_id, l.status
      from langkah l
      where l.no_jo = j.no_jo and l.status <> 'selesai'
      order by l.urut
      limit 1
    ) aktif on true
    where j.terkirim_at is null
      and j.siap_material and j.siap_plat and j.siap_sampel
      and aktif.mesin_id = p_mesin
      and aktif.status = 'menunggu'
  ),
  simpan as (
    select a.urutan, a.p1 from antrean_tersimpan a where a.mesin_id = p_mesin and a.tanggal = p_hari
  ),
  tersimpan as (
    select k.no_jo, k.tgl_kirim, k.prio, u.ord,
           (k.prio = 'P1' and not (k.no_jo = any (s.p1))) as naik
    from kandidat k
    cross join simpan s
    join lateral unnest(s.urutan) with ordinality as u(no, ord) on u.no = k.no_jo
  ),
  dasar as (select * from tersimpan where not naik),
  batas as (select coalesce(min(ord) filter (where prio <> 'P1'), 2147483647) as nilai from dasar),
  baru as (
    select k.no_jo, k.tgl_kirim, k.prio
    from kandidat k
    where exists (select 1 from simpan)
      and not exists (select 1 from tersimpan t where t.no_jo = k.no_jo)
    union all
    select t.no_jo, t.tgl_kirim, t.prio from tersimpan t where t.naik
  ),
  semua as (
    select k.no_jo, k.tgl_kirim, k.prio, 0 as grup, null::bigint as ord
    from kandidat k
    where not exists (select 1 from simpan)
    union all
    select d.no_jo, d.tgl_kirim, d.prio, case when d.ord < b.nilai then 1 else 3 end, d.ord
    from dasar d cross join batas b
    union all
    select n.no_jo, n.tgl_kirim, n.prio, case when n.prio = 'P1' then 2 else 4 end, null
    from baru n
  )
  select (row_number() over (order by grup, ord nulls last, prio, tgl_kirim, no_jo))::int,
         no_jo,
         prio
  from semua
  order by 1
$$;

/** Antrean semua mesin aktif, untuk layar Antrean dan papan. */
create or replace view v_antrean with (security_invoker = true) as
  select m.id as mesin_id, a.posisi, a.no_jo, a.prioritas
  from mesin m
  cross join lateral antrean_mesin(m.id) a
  where m.aktif;

-- Simpan urutan (dipakai ubah_urutan & tetapkan_jadwal; tidak dipanggil langsung)
create or replace function simpan_antrean(
  p_mesin text, p_urutan text[], p_hari date, p_manual boolean, p_ditetapkan_oleh uuid
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_p1 text[] := array(
    select u.no from unnest(p_urutan) u(no) join jo j on j.no_jo = u.no where prioritas_jo(j, p_hari) = 'P1'
  );
begin
  insert into antrean_tersimpan as a (mesin_id, tanggal, urutan, p1, diubah_manual, ditetapkan_oleh, ditetapkan_at)
  values (p_mesin, p_hari, p_urutan, v_p1, p_manual, p_ditetapkan_oleh,
          case when p_ditetapkan_oleh is not null then now() end)
  on conflict (mesin_id, tanggal) do update
    set urutan = excluded.urutan,
        p1 = excluded.p1,
        diubah_manual = a.diubah_manual or excluded.diubah_manual,
        ditetapkan_oleh = coalesce(excluded.ditetapkan_oleh, a.ditetapkan_oleh),
        ditetapkan_at = coalesce(excluded.ditetapkan_at, a.ditetapkan_at),
        diubah_at = now();
end
$$;

/** TL PPIC mengubah urutan antrean satu mesin. Alasan wajib dan tercatat. */
create or replace function ubah_urutan(p_mesin text, p_urutan text[], p_alasan text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := wajib_peran('tl_ppic');
  v_hari date := hari_ini();
  v_alasan text := teks_bersih(p_alasan, 300);
  v_min int := (select min_panjang_alasan from pengaturan where id = 1);
  v_sebelum text[];
begin
  if p_mesin is null or p_urutan is null then raise exception 'Mesin dan urutan wajib diisi.'; end if;
  if coalesce(length(v_alasan), 0) < v_min then
    raise exception 'Alasan ubah urutan wajib diisi (minimal % huruf).', v_min;
  end if;
  perform pg_advisory_xact_lock(hashtext('antrean:' || p_mesin));
  v_sebelum := array(select a.no_jo from antrean_mesin(p_mesin, v_hari) a order by a.posisi);
  if array(select unnest(v_sebelum) order by 1) is distinct from array(select unnest(p_urutan) order by 1) then
    raise exception 'Isi antrean sudah berubah. Buka ulang antrean lalu coba lagi.';
  end if;
  if v_sebelum = p_urutan then
    raise exception 'Urutan belum diubah.';
  end if;
  perform simpan_antrean(p_mesin, p_urutan, v_hari, true, null);
  insert into log_urutan (mesin_id, oleh, alasan, sebelum, sesudah)
  values (p_mesin, v_user, v_alasan, v_sebelum, p_urutan);
end
$$;

/** TL PPIC mengunci urutan hari ini sebagai jadwal. */
create or replace function tetapkan_jadwal(p_mesin text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := wajib_peran('tl_ppic');
  v_hari date := hari_ini();
begin
  perform pg_advisory_xact_lock(hashtext('antrean:' || p_mesin));
  perform simpan_antrean(
    p_mesin, array(select a.no_jo from antrean_mesin(p_mesin, v_hari) a order by a.posisi), v_hari, false, v_user
  );
end
$$;

-- ------------------------------------------------------------ input JO

/**
 * Admin PPIC menyimpan JO baru beserta alurnya (dan data PDF bila ada) dalam satu transaksi.
 * p: { no_jo, no_so, customer, item, qty, tgl_kirim, penting_sales,
 *      siap_material, siap_plat, siap_sampel,
 *      langkah: [{proses, mesin_id}], dokumen?: {no_po, kode_item, ukuran, spec, catatan, tgl_jo,
 *      nama_file, file_pdf, material: [{kode, nama, jumlah, satuan}]} }
 */
create or replace function buat_jo(p jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := wajib_peran('admin_ppic', 'tl_ppic');
  v_no text := upper(trim(p ->> 'no_jo'));
  v_langkah jsonb := coalesce(p -> 'langkah', '[]'::jsonb);
  v_dok jsonb := coalesce(p -> 'dokumen', '{}'::jsonb);
  v_n int;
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

  if jsonb_typeof(v_langkah) <> 'array' or jsonb_array_length(v_langkah) = 0 then
    raise exception 'Alur proses minimal satu proses.';
  end if;
  v_n := jsonb_array_length(v_langkah);
  if v_n > 30 then raise exception 'Alur proses maksimal 30 proses.'; end if;
  if teks_bersih(v_dok ->> 'file_pdf') is not null
     and ((v_dok ->> 'file_pdf') !~ '^[0-9]{4}/[A-Za-z0-9._-]+\.pdf$' or (v_dok ->> 'file_pdf') ~ '\.\.') then
    raise exception 'Format path file PDF tidak valid.';
  end if;
  if (select tahap from proses where nama = v_langkah -> (v_n - 1) ->> 'proses') is distinct from 'qc' then
    raise exception 'Alur proses harus diakhiri QC.';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(v_langkah) e
    where not exists (
      select 1 from mesin m where m.id = e ->> 'mesin_id' and m.proses = e ->> 'proses' and m.aktif
    )
  ) then
    raise exception 'Setiap proses harus punya mesin yang sesuai.';
  end if;

  insert into jo (
    no_jo, no_so, customer, item, qty, tgl_kirim, penting_sales,
    siap_material, siap_plat, siap_sampel,
    no_po, kode_item, ukuran, spec, catatan, tgl_jo, nama_file_pdf, file_pdf, dibuat_oleh
  ) values (
    v_no, teks_bersih(p ->> 'no_so', 100), teks_bersih(p ->> 'customer', 200), teks_bersih(p ->> 'item', 300),
    v_qty, v_tgl, coalesce((p ->> 'penting_sales')::boolean, false),
    coalesce((p ->> 'siap_material')::boolean, false),
    coalesce((p ->> 'siap_plat')::boolean, false),
    coalesce((p ->> 'siap_sampel')::boolean, false),
    teks_bersih(v_dok ->> 'no_po', 100), teks_bersih(v_dok ->> 'kode_item', 100),
    teks_bersih(v_dok ->> 'ukuran', 100), teks_bersih(v_dok ->> 'spec'), teks_bersih(v_dok ->> 'catatan'),
    case when coalesce(v_dok ->> 'tgl_jo', '') ~ '^\d{4}-\d{2}-\d{2}$' then (v_dok ->> 'tgl_jo')::date end,
    teks_bersih(v_dok ->> 'nama_file', 200), teks_bersih(v_dok ->> 'file_pdf', 300), v_user
  );

  insert into langkah (no_jo, urut, proses, mesin_id)
  select v_no, e.ord, e.val ->> 'proses', e.val ->> 'mesin_id'
  from jsonb_array_elements(v_langkah) with ordinality as e(val, ord);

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

/** Centang kesiapan (Daftar Kejar). Terkunci begitu JO mulai diproses. */
create or replace function atur_kesiapan(p_no_jo text, p_kunci text, p_nilai boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := wajib_peran('admin_ppic', 'tl_ppic');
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

/** Keputusan TL PPIC soal "penting" (null = kembali ikut pengajuan Sales). */
create or replace function atur_penting_tl(p_no_jo text, p_nilai boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := wajib_peran('tl_ppic');
begin
  update jo set penting_tl = p_nilai where no_jo = upper(trim(p_no_jo)) and terkirim_at is null;
  if not found then raise exception 'JO % tidak ditemukan atau sudah dikirim.', upper(trim(p_no_jo)); end if;
end
$$;

-- ------------------------------------------------------------ scan

/** KIRIM di gudang: hanya JO yang semua prosesnya (termasuk QC) selesai. */
create or replace function scan_gudang(v_jo jo, p_aksi aksi_scan, v_user uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_aksi <> 'kirim' then raise exception 'Di gudang hanya ada aksi KIRIM.'; end if;
  if exists (select 1 from langkah where no_jo = v_jo.no_jo and status <> 'selesai') then
    raise exception '% belum lolos semua proses (termasuk QC). Barang belum boleh masuk gudang.', v_jo.no_jo;
  end if;
  update jo set terkirim_at = now() where no_jo = v_jo.no_jo;
  insert into riwayat_scan (no_jo, aksi, operator_id) values (v_jo.no_jo, 'kirim', v_user);
  return jsonb_build_object('no_jo', v_jo.no_jo, 'aksi', 'kirim');
end
$$;

/**
 * Satu scan operator: MULAI / BERHENTI / LANJUT / SELESAI di mesin, atau KIRIM di gudang ('gudang').
 * Aturan sama dengan cekScan + terapkanAksi di prototipe.
 */
create or replace function scan_aksi(
  p_no_jo text,
  p_stasiun text,
  p_aksi aksi_scan,
  p_alasan text default null,
  p_qty_baik integer default null,
  p_qty_reject integer default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gudang boolean := p_stasiun = 'gudang';
  v_user uuid;
  v_no text := upper(trim(coalesce(p_no_jo, '')));
  v_jo jo;
  v_l langkah;
  v_boleh aksi_scan[];
  v_lain text;
  v_ms bigint;
  v_alasan text := teks_bersih(p_alasan, 200);
  v_constraint text;
begin
  if v_gudang then
    v_user := wajib_peran('gudang', 'tl_ppic');
  else
    v_user := wajib_peran('operator', 'tl_ppic');
  end if;
  if v_no = '' then raise exception 'Scan QR atau ketik No. JO dulu.'; end if;

  select * into v_jo from jo where no_jo = v_no for update;
  if not found then raise exception 'JO % tidak ditemukan.', v_no; end if;
  if v_jo.terkirim_at is not null then raise exception '% sudah dikirim.', v_no; end if;
  if v_gudang then return scan_gudang(v_jo, p_aksi, v_user); end if;

  if not exists (select 1 from mesin where id = p_stasiun) then
    raise exception 'Stasiun % tidak dikenal.', p_stasiun;
  end if;
  if not (v_jo.siap_material and v_jo.siap_plat and v_jo.siap_sampel) then
    raise exception '% belum siap (kesiapan belum lengkap). Belum boleh naik mesin.', v_no;
  end if;

  select * into v_l from langkah where no_jo = v_no and status <> 'selesai' order by urut limit 1 for update;
  if not found then raise exception 'Semua proses % sudah selesai. Bawa ke gudang.', v_no; end if;
  if v_l.mesin_id <> p_stasiun then
    raise exception 'Barang belum boleh pindah. % sekarang di proses % (%), status %.',
      v_no, v_l.proses, (select nama from mesin where id = v_l.mesin_id), upper(v_l.status::text);
  end if;

  v_boleh := case v_l.status
               when 'jalan' then array['berhenti', 'selesai']
               when 'berhenti' then array['lanjut', 'selesai']
               else array['mulai']
             end::aksi_scan[];
  if not (p_aksi = any (v_boleh)) then
    raise exception 'Aksi % tidak berlaku untuk % saat ini.', upper(p_aksi::text), v_no;
  end if;

  if p_aksi = 'mulai' then
    -- mesin nonaktif tidak menerima JO baru; JO yang sudah di mesin tetap bisa diselesaikan
    if not (select aktif from mesin where id = p_stasiun) then
      raise exception 'Mesin % sedang nonaktif. Tidak bisa MULAI JO baru.', p_stasiun;
    end if;
    perform pg_advisory_xact_lock(hashtext('antrean:' || p_stasiun));
    select l.no_jo into v_lain
      from langkah l join jo j using (no_jo)
     where l.mesin_id = p_stasiun and l.status in ('jalan', 'berhenti') and j.terkirim_at is null
     limit 1;
    if v_lain is not null then raise exception 'Mesin masih memproses %. SELESAI-kan dulu.', v_lain; end if;
    select a.no_jo into v_lain from antrean_mesin(p_stasiun) a order by a.posisi limit 1;
    if v_lain is not null and v_lain <> v_no then
      raise exception 'Bukan giliran %. Giliran berikutnya: %. Minta TL PPIC ubah urutan bila perlu.', v_no, v_lain;
    end if;
  end if;

  v_ms := v_l.akumulasi_ms + case
            when v_l.status = 'jalan' then (extract(epoch from (now() - v_l.jalan_sejak)) * 1000)::bigint
            else 0
          end;

  case p_aksi
    when 'mulai' then
      update langkah set status = 'jalan', operator_id = v_user, mulai_at = now(), jalan_sejak = now()
       where no_jo = v_no and urut = v_l.urut;
    when 'lanjut' then
      update langkah set status = 'jalan', operator_id = v_user, jalan_sejak = now(),
                         berhenti_sejak = null, alasan_berhenti = null
       where no_jo = v_no and urut = v_l.urut;
    when 'berhenti' then
      if v_alasan is null then raise exception 'Pilih alasan BERHENTI dulu.'; end if;
      update langkah set status = 'berhenti', akumulasi_ms = v_ms, jalan_sejak = null,
                         berhenti_sejak = now(), alasan_berhenti = v_alasan
       where no_jo = v_no and urut = v_l.urut;
    when 'selesai' then
      if p_qty_baik is null or p_qty_baik <= 0 then raise exception 'Hasil baik harus lebih dari 0.'; end if;
      if p_qty_reject is null or p_qty_reject < 0 then raise exception 'Reject harus angka bulat, minimal 0.'; end if;
      update langkah set status = 'selesai', operator_id = v_user, akumulasi_ms = v_ms, jalan_sejak = null,
                         berhenti_sejak = null, alasan_berhenti = null, selesai_at = now(),
                         qty_baik = p_qty_baik, qty_reject = p_qty_reject
       where no_jo = v_no and urut = v_l.urut;
    else
      raise exception 'Aksi % tidak dikenal.', p_aksi;
  end case;

  insert into riwayat_scan (no_jo, urut, mesin_id, aksi, operator_id, alasan, qty_baik, qty_reject)
  values (
    v_no, v_l.urut, p_stasiun, p_aksi, v_user,
    case when p_aksi = 'berhenti' then v_alasan end,
    case when p_aksi = 'selesai' then p_qty_baik end,
    case when p_aksi = 'selesai' then p_qty_reject end
  );
  return jsonb_build_object('no_jo', v_no, 'urut', v_l.urut, 'aksi', p_aksi);
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'langkah_satu_jo_per_mesin' then
      raise exception 'Mesin sedang dipakai JO lain. Muat ulang lalu coba lagi.';
    end if;
    raise;
end
$$;
