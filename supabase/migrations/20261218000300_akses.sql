-- =====================================================================
-- Hak akses (Row Level Security) & realtime
--
--   Peran        Baca                      Ubah
--   ----------   -----------------------   --------------------------------------------
--   admin_ppic   semua (kecuali NIK)       RPC buat_jo, atur_kesiapan; tambah/ubah master
--   tl_ppic      semua (kecuali NIK)       semua RPC + ubah_urutan, tetapkan_jadwal,
--                                          atur_penting_tl; ubah pengaturan
--   operator     semua (kecuali NIK)       RPC scan_aksi di mesin
--   gudang       semua (kecuali NIK)       RPC scan_aksi 'gudang' (KIRIM)
--   sales        semua (kecuali NIK)       —
--   anon         —                         —
--
-- Tabel transaksi (jo, langkah, riwayat_scan, antrean, log) hanya bisa diubah lewat RPC.
-- Master data hanya bisa ditambah/diubah, tidak dihapus (nonaktifkan dengan kolom "aktif").
-- =====================================================================

alter table pengaturan enable row level security;
alter table profil enable row level security;
alter table proses enable row level security;
alter table mesin enable row level security;
alter table alasan_berhenti enable row level security;
alter table jo enable row level security;
alter table jo_material enable row level security;
alter table langkah enable row level security;
alter table riwayat_scan enable row level security;
alter table antrean_tersimpan enable row level security;
alter table log_urutan enable row level security;

-- ------------------------------------------------------------ hak dasar tabel
-- Supabase memberi ALL ke anon/authenticated secara bawaan. Persempit:
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;

-- NIK dipakai untuk login: jangan bisa dibaca sesama pengguna.
revoke select on profil from authenticated;
grant select (id, nama, peran, aktif) on profil to authenticated;

-- Master data: tambah & ubah saja (tidak ada DELETE).
grant insert, update on proses, mesin, alasan_berhenti to authenticated;
grant update on pengaturan to authenticated;

-- Objek yang dibuat migrasi berikutnya juga tertutup secara bawaan.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- ------------------------------------------------------------ baca
-- Semua pengguna terdaftar & aktif boleh membaca (papan bersifat terbuka di pabrik).
-- "(select peran_saya())" dihitung sekali per query, bukan per baris.
create policy baca_pengaturan on pengaturan for select to authenticated using ((select peran_saya()) is not null);
create policy baca_profil on profil for select to authenticated
  using ((select peran_saya()) is not null or id = (select auth.uid()));
create policy baca_proses on proses for select to authenticated using ((select peran_saya()) is not null);
create policy baca_mesin on mesin for select to authenticated using ((select peran_saya()) is not null);
create policy baca_alasan on alasan_berhenti for select to authenticated using ((select peran_saya()) is not null);
create policy baca_jo on jo for select to authenticated using ((select peran_saya()) is not null);
create policy baca_jo_material on jo_material for select to authenticated using ((select peran_saya()) is not null);
create policy baca_langkah on langkah for select to authenticated using ((select peran_saya()) is not null);
create policy baca_riwayat on riwayat_scan for select to authenticated using ((select peran_saya()) is not null);
create policy baca_antrean on antrean_tersimpan for select to authenticated using ((select peran_saya()) is not null);
create policy baca_log_urutan on log_urutan for select to authenticated using ((select peran_saya()) is not null);

-- ------------------------------------------------------------ master data
create policy tambah_proses on proses for insert to authenticated
  with check ((select peran_saya()) in ('admin_ppic', 'tl_ppic'));
create policy ubah_proses on proses for update to authenticated
  using ((select peran_saya()) in ('admin_ppic', 'tl_ppic')) with check ((select peran_saya()) in ('admin_ppic', 'tl_ppic'));
create policy tambah_mesin on mesin for insert to authenticated
  with check ((select peran_saya()) in ('admin_ppic', 'tl_ppic'));
create policy ubah_mesin on mesin for update to authenticated
  using ((select peran_saya()) in ('admin_ppic', 'tl_ppic')) with check ((select peran_saya()) in ('admin_ppic', 'tl_ppic'));
create policy tambah_alasan on alasan_berhenti for insert to authenticated
  with check ((select peran_saya()) in ('admin_ppic', 'tl_ppic'));
create policy ubah_alasan on alasan_berhenti for update to authenticated
  using ((select peran_saya()) in ('admin_ppic', 'tl_ppic')) with check ((select peran_saya()) in ('admin_ppic', 'tl_ppic'));
create policy ubah_pengaturan on pengaturan for update to authenticated
  using ((select peran_saya()) = 'tl_ppic') with check ((select peran_saya()) = 'tl_ppic');
-- profil (akun & peran) dikelola lewat dashboard Supabase / service role, bukan dari aplikasi.

-- ------------------------------------------------------------ fungsi
-- Cabut semua hak EXECUTE bawaan, lalu buka hanya RPC yang memang untuk aplikasi.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  hari_ini(),
  peran_saya(),
  prioritas_jo(jo, date),
  antrean_mesin(text, date),
  buat_jo(jsonb),
  atur_kesiapan(text, text, boolean),
  atur_penting_tl(text, boolean),
  scan_aksi(text, text, aksi_scan, text, integer, integer),
  ubah_urutan(text, text[], text),
  tetapkan_jadwal(text)
to authenticated;
-- wajib_peran, teks_bersih, simpan_antrean, scan_gudang, cek_zona_waktu hanya dipakai dari dalam database.

-- ------------------------------------------------------------ realtime
-- Papan, layar scan, dan antrean berlangganan perubahan tabel berikut (aman dijalankan ulang).
do $$
declare
  t text;
begin
  foreach t in array array['jo', 'langkah', 'riwayat_scan', 'antrean_tersimpan'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;
