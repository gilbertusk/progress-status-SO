-- =====================================================================
-- Papan Produksi JO — skema inti
-- "Satu JO, Satu QR, Satu Papan"
--
-- Prinsip:
--   * Tabel hanya bisa DIBACA langsung oleh aplikasi. Semua perubahan
--     (input JO, scan, ubah urutan) lewat fungsi RPC di file _logika.sql,
--     supaya aturan pabrik tidak bisa diakali dari HP.
--   * Nama tabel/kolom bahasa Indonesia, sama dengan prototipe.
-- =====================================================================

create type peran_pengguna as enum ('admin_ppic', 'tl_ppic', 'operator', 'gudang', 'sales');
create type tahap_proses as enum ('cetak', 'finishing', 'qc');
create type status_langkah as enum ('menunggu', 'jalan', 'berhenti', 'selesai');
create type aksi_scan as enum ('mulai', 'berhenti', 'lanjut', 'selesai', 'kirim');

-- ------------------------------------------------------------ pengaturan
-- Satu baris saja. Angka yang sekarang masih asumsi bisa diubah TL PPIC.
create table pengaturan (
  id smallint primary key default 1 check (id = 1),
  ambang_mendesak_hari smallint not null default 7 check (ambang_mendesak_hari between 0 and 60),
  jam_kerja_per_hari smallint not null default 16 check (jam_kerja_per_hari between 1 and 24),
  min_panjang_alasan smallint not null default 5 check (min_panjang_alasan between 1 and 100),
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
-- Satu baris per akun Supabase Auth. Operator login dengan NIK + PIN.
create table profil (
  id uuid primary key references auth.users (id) on delete cascade,
  nik text not null unique check (length(trim(nik)) > 0),
  nama text not null check (length(trim(nama)) > 0),
  peran peran_pengguna not null,
  aktif boolean not null default true,
  dibuat_at timestamptz not null default now()
);

-- ------------------------------------------------------------ master data
create table proses (
  nama text primary key check (length(trim(nama)) > 0),
  tahap tahap_proses not null,
  urut smallint not null default 0
);

create table mesin (
  id text primary key check (id ~ '^[a-z0-9-]+$' and id <> 'gudang'),
  nama text not null check (length(trim(nama)) > 0),
  proses text not null references proses (nama) on update cascade,
  kapasitas_per_jam integer not null check (kapasitas_per_jam > 0),
  aktif boolean not null default true,
  unique (id, proses)
);

create table alasan_berhenti (
  id smallint generated always as identity primary key,
  teks text not null unique check (length(trim(teks)) > 0),
  urut smallint not null default 0,
  aktif boolean not null default true
);

-- ------------------------------------------------------------ job order
create table jo (
  no_jo text primary key check (no_jo = upper(trim(no_jo)) and length(no_jo) between 1 and 40),
  no_so text not null check (length(trim(no_so)) > 0),
  customer text not null check (length(trim(customer)) > 0),
  item text not null check (length(trim(item)) > 0),
  qty integer not null check (qty > 0),
  tgl_kirim date not null,
  penting_sales boolean not null default false,
  penting_tl boolean,                       -- null = ikut pengajuan Sales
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

-- Alur proses JO: satu baris per proses, urut 1..n, terakhir QC
create table langkah (
  no_jo text not null references jo (no_jo) on delete cascade,
  urut smallint not null check (urut >= 1),
  proses text not null,
  mesin_id text not null,
  status status_langkah not null default 'menunggu',
  operator_id uuid references profil (id),
  mulai_at timestamptz,
  jalan_sejak timestamptz,
  akumulasi_ms bigint not null default 0 check (akumulasi_ms >= 0),
  berhenti_sejak timestamptz,
  alasan_berhenti text,
  selesai_at timestamptz,
  qty_baik integer check (qty_baik >= 0),
  qty_reject integer check (qty_reject >= 0),
  primary key (no_jo, urut),
  -- mesin harus cocok dengan prosesnya
  foreign key (mesin_id, proses) references mesin (id, proses) on update cascade,
  check (status <> 'jalan' or jalan_sejak is not null),
  check (status <> 'berhenti' or (berhenti_sejak is not null and alasan_berhenti is not null)),
  check ((status = 'selesai') = (selesai_at is not null and qty_baik is not null and qty_reject is not null)),
  check (status <> 'selesai' or qty_baik > 0)
);
-- Satu mesin hanya boleh memegang satu JO yang JALAN/BERHENTI.
create unique index langkah_satu_jo_per_mesin on langkah (mesin_id) where status in ('jalan', 'berhenti');
create index langkah_mesin_status_idx on langkah (mesin_id, status);

-- Jejak setiap scan (tidak pernah diubah/dihapus)
create table riwayat_scan (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  no_jo text not null references jo (no_jo) on delete cascade,
  urut smallint,                            -- null untuk KIRIM di gudang
  mesin_id text references mesin (id),      -- null = gudang
  aksi aksi_scan not null,
  operator_id uuid not null references profil (id),
  alasan text,
  qty_baik integer,
  qty_reject integer,
  check ((aksi = 'kirim') = (mesin_id is null and urut is null))
);
create index riwayat_scan_jo_idx on riwayat_scan (no_jo, at desc);
create index riwayat_scan_at_idx on riwayat_scan (at desc);

-- Urutan antrean yang diubah manual / ditetapkan TL PPIC. Hanya berlaku pada tanggalnya.
create table antrean_tersimpan (
  mesin_id text not null references mesin (id) on delete restrict,
  tanggal date not null,
  urutan text[] not null,
  p1 text[] not null default '{}',          -- JO yang sudah P1 saat urutan disimpan
  diubah_manual boolean not null default false,
  ditetapkan_oleh uuid references profil (id),
  ditetapkan_at timestamptz,
  diubah_at timestamptz not null default now(),
  primary key (mesin_id, tanggal)
);

create table log_urutan (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  mesin_id text not null references mesin (id) on delete restrict,
  oleh uuid not null references profil (id),
  alasan text not null,
  sebelum text[] not null,
  sesudah text[] not null
);
create index log_urutan_mesin_idx on log_urutan (mesin_id, at desc);
