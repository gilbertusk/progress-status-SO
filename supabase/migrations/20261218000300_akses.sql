-- =====================================================================
-- Hak akses (Row Level Security) & realtime
--
--   Peran        Ubah (semua peran bisa membaca, kecuali NIK)
--   ----------   -------------------------------------------------------------
--   tl_area      scan_jo di area yang tercatat di profil.area
--   admin_ppic   buat_jo, atur_kesiapan
--   ppic         atur_penting
--   master       semuanya + master data + pengaturan
--   lihat        —  (Sales, CS, manajemen)
--   anon         —  (juga tidak bisa membaca)
--
-- Tabel transaksi (jo, langkah, scan_event) hanya bisa diubah lewat RPC.
-- Master data hanya bisa ditambah/diubah, tidak dihapus (nonaktifkan dengan kolom "aktif").
-- =====================================================================

alter table pengaturan enable row level security;
alter table profil enable row level security;
alter table proses enable row level security;
alter table mesin enable row level security;
alter table jo enable row level security;
alter table jo_item enable row level security;
alter table jo_material enable row level security;
alter table langkah enable row level security;
alter table scan_event enable row level security;

-- ------------------------------------------------------------ hak dasar tabel
-- Supabase memberi ALL ke anon/authenticated secara bawaan. Persempit:
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;

-- NIK dipakai untuk login: jangan bisa dibaca sesama pengguna.
revoke select on profil from authenticated;
grant select (id, nama, peran, area, aktif) on profil to authenticated;

-- Master data: tambah & ubah saja (tidak ada DELETE).
grant insert, update on proses, mesin to authenticated;
grant update on pengaturan to authenticated;

-- Objek yang dibuat migrasi berikutnya juga tertutup secara bawaan.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
-- Hak EXECUTE bawaan untuk PUBLIC hanya bisa dicabut tanpa "in schema".
alter default privileges revoke execute on functions from public;

-- ------------------------------------------------------------ baca
-- Semua pengguna terdaftar & aktif boleh membaca (papan bersifat terbuka di pabrik).
-- "(select peran_saya())" dihitung sekali per query, bukan per baris.
create policy baca_pengaturan on pengaturan for select to authenticated using ((select peran_saya()) is not null);
create policy baca_profil on profil for select to authenticated
  using ((select peran_saya()) is not null or id = (select auth.uid()));
create policy baca_proses on proses for select to authenticated using ((select peran_saya()) is not null);
create policy baca_mesin on mesin for select to authenticated using ((select peran_saya()) is not null);
create policy baca_jo on jo for select to authenticated using ((select peran_saya()) is not null);
create policy baca_jo_item on jo_item for select to authenticated using ((select peran_saya()) is not null);
create policy baca_jo_material on jo_material for select to authenticated using ((select peran_saya()) is not null);
create policy baca_langkah on langkah for select to authenticated using ((select peran_saya()) is not null);
create policy baca_scan_event on scan_event for select to authenticated using ((select peran_saya()) is not null);

-- ------------------------------------------------------------ master data
create policy tambah_proses on proses for insert to authenticated
  with check ((select peran_saya()) = 'master');
create policy ubah_proses on proses for update to authenticated
  using ((select peran_saya()) = 'master') with check ((select peran_saya()) = 'master');
create policy tambah_mesin on mesin for insert to authenticated
  with check ((select peran_saya()) = 'master');
create policy ubah_mesin on mesin for update to authenticated
  using ((select peran_saya()) = 'master') with check ((select peran_saya()) = 'master');
create policy ubah_pengaturan on pengaturan for update to authenticated
  using ((select peran_saya()) = 'master') with check ((select peran_saya()) = 'master');
-- profil (akun & peran) dikelola lewat dashboard Supabase / service role, bukan dari aplikasi.

-- ------------------------------------------------------------ fungsi
-- Cabut semua hak EXECUTE bawaan, lalu buka hanya RPC yang memang untuk aplikasi.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  hari_ini(),
  peran_saya(),
  buat_jo(jsonb),
  atur_kesiapan(text, text, boolean),
  atur_penting(text, boolean),
  scan_jo(text, area_produksi, aksi_scan, int, text[], int, int)
to authenticated;
-- Fungsi lain (wajib_peran, periksa_scan, jalankan_scan, ...) hanya dipakai dari dalam database.

-- ------------------------------------------------------------ realtime
-- Papan dan layar scan berlangganan perubahan tabel berikut (aman dijalankan ulang).
do $$
declare
  t text;
begin
  foreach t in array array['jo', 'langkah', 'scan_event'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;
