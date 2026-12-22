-- =====================================================================
-- Tracking JO dengan QR — skema inti
-- "Satu JO, Satu QR, Satu Papan"
--
-- Prinsip:
--   * Tabel hanya bisa DIBACA langsung oleh aplikasi. Semua perubahan
--     (input JO, scan) lewat fungsi RPC di file _logika.sql,
--     supaya aturan pabrik tidak bisa diakali dari HP.
--   * Nama tabel/kolom bahasa Indonesia, sama dengan aplikasi.
-- =====================================================================

create type peran_pengguna as enum ('tl_area', 'admin_ppic', 'ppic', 'master', 'lihat');
create type area_produksi as enum ('plat', 'cetak', 'finishing', 'qc', 'gudang');
create type status_langkah as enum ('menunggu', 'dikerjakan', 'selesai');
create type aksi_scan as enum ('cek', 'terima', 'mesin', 'serah');

-- ------------------------------------------------------------ pengaturan
-- Satu baris saja, diubah Master Account.
create table pengaturan (
  id smallint primary key default 1 check (id = 1),
  toleransi_qty_persen smallint not null default 5 check (toleransi_qty_persen between 0 and 50),
  detik_scan_ganda smallint not null default 60 check (detik_scan_ganda between 0 and 600),
  zona_waktu text not null default 'Asia/Jakarta'
);
insert into pengaturan default values;

-- Zona waktu harus dikenal PostgreSQL; kalau salah, hari_ini() dan semua RPC ikut gagal.
create or replace function cek_zona_waktu() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.zona_waktu) then
    raise exception 'Nama zona waktu "%" tidak dikenal.', new.zona_waktu;
  end if;
  return new;
end
$$;
create trigger pengaturan_zona_waktu before insert or update of zona_waktu on pengaturan
  for each row execute function cek_zona_waktu();

-- ------------------------------------------------------------ pengguna
-- Satu baris per akun Supabase Auth. Login dengan NIK + PIN.
-- area: area yang boleh di-scan TL. TL pengganti cukup ditambah areanya di sini.
create table profil (
  id uuid primary key references auth.users (id) on delete cascade,
  nik text not null unique check (length(trim(nik)) > 0),
  nama text not null check (length(trim(nama)) > 0),
  peran peran_pengguna not null,
  area area_produksi[] not null default '{}',
  aktif boolean not null default true,
  dibuat_at timestamptz not null default now(),
  check (peran <> 'tl_area' or cardinality(area) > 0)
);

-- ------------------------------------------------------------ master data
create table proses (
  nama text primary key check (length(trim(nama)) > 0),
  tahap area_produksi not null,
  urut smallint not null default 0
);

create table mesin (
  id text primary key check (id ~ '^[a-z0-9-]+$'),
  nama text not null check (length(trim(nama)) > 0),
  proses text not null references proses (nama) on update cascade,
  kapasitas_per_jam integer not null check (kapasitas_per_jam > 0),
  aktif boolean not null default true
);

-- ------------------------------------------------------------ kode QR
/** 6 karakter acak tanpa I, O, 0, 1. Memakai gen_random_uuid() (acak kriptografis, bawaan PostgreSQL). */
create or replace function kode_qr_acak() returns text
language sql volatile set search_path = pg_catalog, pg_temp as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', get_byte(u.b, i) % 32 + 1, 1), '' order by i)
  from (select uuid_send(gen_random_uuid()) as b) u, generate_series(0, 5) i
$$;

-- ------------------------------------------------------------ job order
create table jo (
  no_jo text primary key check (no_jo = upper(trim(no_jo)) and length(no_jo) between 1 and 40),
  kode_qr text not null unique check (kode_qr ~ '^[A-HJ-NP-Z2-9]{6}$'),
  no_so text not null check (length(trim(no_so)) > 0),
  customer text not null check (length(trim(customer)) > 0),
  item text not null check (length(trim(item)) > 0),
  qty integer not null check (qty > 0),
  tgl_kirim date not null,
  penting_sales boolean not null default false,
  penting_ppic boolean,                     -- null = ikut pengajuan Sales
  siap_material boolean not null default false,
  siap_plat boolean not null default false,
  siap_sampel boolean not null default false,
  -- data tambahan dari PDF JO (boleh kosong untuk JO yang diketik manual)
  no_po text,
  kode_item text,
  ukuran text,
  spec text,
  catatan text,
  tgl_jo date,
  nama_file_pdf text,
  file_pdf text,                            -- path di Storage bucket "jo-pdf"
  terkirim_at timestamptz,
  dibuat_at timestamptz not null default now(),
  dibuat_oleh uuid references profil (id)
);
create index jo_aktif_idx on jo (tgl_kirim) where terkirim_at is null;
create index jo_no_so_idx on jo (no_so);

-- Rincian ukuran dari PDF JO. Pelacakan tetap per JO; ini hanya keterangan.
create table jo_item (
  no_jo text not null references jo (no_jo) on delete cascade,
  urut smallint not null check (urut >= 1),
  kode text not null,
  nama text not null default '',
  ukuran text not null default '',
  qty int check (qty >= 0),
  primary key (no_jo, urut)
);

-- Material/BOM dari PDF JO
create table jo_material (
  no_jo text not null references jo (no_jo) on delete cascade,
  urut smallint not null check (urut >= 1),
  kode text not null,
  nama text not null default '',
  jumlah numeric(14, 4),
  satuan text not null default '',
  primary key (no_jo, urut)
);

-- Rute JO: satu baris per proses, urut 1..n, terakhir Gudang
create table langkah (
  no_jo text not null references jo (no_jo) on delete cascade,
  urut smallint not null check (urut >= 1),
  proses text not null references proses (nama) on update cascade,
  status status_langkah not null default 'menunggu',
  mesin_ids text[] not null default '{}',   -- diperiksa scan_jo terhadap master mesin
  diterima_oleh uuid references profil (id),
  diterima_at timestamptz,
  diserahkan_oleh uuid references profil (id),
  selesai_at timestamptz,
  qty_baik integer check (qty_baik > 0),    -- null untuk Plat (tidak dihitung pcs)
  qty_reject integer check (qty_reject >= 0),
  primary key (no_jo, urut),
  check ((status = 'menunggu') = (diterima_at is null)),
  check ((status = 'selesai') = (selesai_at is not null)),
  check ((qty_baik is null) = (qty_reject is null))
);

-- Setiap scan, termasuk yang ditolak. Tidak pernah diubah atau dihapus.
create table scan_event (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),    -- jam server
  no_jo text references jo (no_jo) on delete restrict,   -- null = kode tidak dikenal
  kode text not null,
  urut smallint,
  proses text,
  area area_produksi not null,
  aksi aksi_scan not null,
  oleh uuid not null references profil (id),
  ditolak boolean not null default false,
  alasan text,
  mesin_ids text[] not null default '{}',
  qty_baik integer,
  qty_reject integer,
  check (ditolak = (alasan is not null)),
  check (ditolak or no_jo is not null)
);
create index scan_event_jo_idx on scan_event (no_jo, id desc);
create index scan_event_oleh_idx on scan_event (oleh, id desc);

create or replace function tolak_ubah_log() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Catatan scan tidak boleh diubah atau dihapus.';
end
$$;
create trigger scan_event_tetap before update or delete on scan_event
  for each row execute function tolak_ubah_log();
create trigger scan_event_tanpa_truncate before truncate on scan_event
  for each statement execute function tolak_ubah_log();
