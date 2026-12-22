-- Uji rancangan database. Jalankan setelah 00_tiruan_supabase.sql, migrasi 0001–0003, dan seed.sql.
-- Gagal = psql berhenti dengan pesan galat (pakai -v ON_ERROR_STOP=1).

\set QUIET on
set client_min_messages = warning;

-- ------------------------------------------------------------ alat uji
create schema uji;
grant usage on schema uji to anon, authenticated;

create function uji.cek(kondisi boolean, pesan text) returns void language plpgsql as $$
begin
  if kondisi is not true then raise exception 'UJI GAGAL: %', pesan; end if;
end $$;

create function uji.harus_gagal(perintah text, pola text) returns void language plpgsql as $$
declare
  v_berhasil boolean := false;
begin
  begin
    execute perintah;
    v_berhasil := true;
  exception when others then
    if sqlerrm !~* pola then
      raise exception 'UJI GAGAL: galat untuk [%] seharusnya cocok "%", ternyata: %', perintah, pola, sqlerrm;
    end if;
  end;
  if v_berhasil then raise exception 'UJI GAGAL: seharusnya ditolak: %', perintah; end if;
end $$;

create function uji.sebagai(nama text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', case nama
    when 'admin' then '00000000-0000-0000-0000-000000000001'
    when 'ppic' then '00000000-0000-0000-0000-000000000002'
    when 'tl_plat_cetak' then '00000000-0000-0000-0000-000000000003'
    when 'tl_finishing' then '00000000-0000-0000-0000-000000000004'
    when 'master' then '00000000-0000-0000-0000-000000000005'
    when 'lihat' then '00000000-0000-0000-0000-000000000006'
    when 'nonaktif' then '00000000-0000-0000-0000-000000000007'
    else '' end, false);
$$;

create function uji.jo(p_no text, p_rute jsonb default '["Plat","Flexo","Slitting","Hot Cut","QC"]', p_hari int default 20)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'no_jo', p_no, 'no_so', 'SO-' || p_no, 'customer', 'Customer A', 'item', 'Label', 'qty', 1000,
    'tgl_kirim', (public.hari_ini() + p_hari)::text, 'penting_sales', false,
    'siap_material', true, 'siap_plat', false, 'siap_sampel', true, 'rute', p_rute)
$$;

/** Nomor langkah yang sekarang aktif, seperti yang dilihat TL di layar. */
create function uji.urut(p_kode text) returns int language sql stable as $$
  select coalesce((select l.urut from public.langkah l join public.jo j using (no_jo)
    where p_kode in (j.no_jo, j.kode_qr) and l.status <> 'selesai' order by l.urut limit 1), 1)
$$;

/** Scan harus berhasil dan bukan duplikat. */
create function uji.ok(p_kode text, p_area text, p_aksi text, p_baik int default null, p_reject int default null, p_mesin text[] default null)
returns void language plpgsql as $$
declare v jsonb := public.scan_jo(p_kode, p_area::public.area_produksi, p_aksi::public.aksi_scan, uji.urut(p_kode), p_mesin, p_baik, p_reject);
begin
  if v <> '{"ok": true, "pesan": "", "duplikat": false}' then
    raise exception 'UJI GAGAL: % % % seharusnya berhasil: %', p_kode, p_aksi, p_area, v;
  end if;
end $$;

/** Scan harus ditolak dengan pesan yang cocok, dan penolakannya tercatat. */
create function uji.tolak(p_pola text, p_kode text, p_area text, p_aksi text, p_baik int default null, p_reject int default null, p_mesin text[] default null)
returns void language plpgsql as $$
declare v jsonb := public.scan_jo(p_kode, p_area::public.area_produksi, p_aksi::public.aksi_scan, uji.urut(p_kode), p_mesin, p_baik, p_reject);
begin
  if (v ->> 'ok')::boolean or v ->> 'pesan' !~* p_pola then
    raise exception 'UJI GAGAL: % % % seharusnya ditolak "%": %', p_kode, p_aksi, p_area, p_pola, v;
  end if;
  if not exists (select 1 from public.scan_event where ditolak and alasan = v ->> 'pesan' and aksi::text = p_aksi and area::text = p_area) then
    raise exception 'UJI GAGAL: penolakan "%" tidak tercatat', v ->> 'pesan';
  end if;
end $$;

grant execute on all functions in schema uji to anon, authenticated;

-- ------------------------------------------------------------ pengguna
insert into auth.users (id) select ('00000000-0000-0000-0000-00000000000' || n)::uuid from generate_series(1, 7) n;
insert into profil (id, nik, nama, peran, area, aktif) values
  ('00000000-0000-0000-0000-000000000001', 'A01', 'Admin', 'admin_ppic', '{}', true),
  ('00000000-0000-0000-0000-000000000002', 'P01', 'PPIC', 'ppic', '{}', true),
  ('00000000-0000-0000-0000-000000000003', 'T01', 'Andi', 'tl_area', '{plat,cetak}', true),
  ('00000000-0000-0000-0000-000000000004', 'T02', 'Citra', 'tl_area', '{finishing}', true),
  ('00000000-0000-0000-0000-000000000005', 'M01', 'Master', 'master', '{}', true),
  ('00000000-0000-0000-0000-000000000006', 'S01', 'Sales', 'lihat', '{}', true),
  ('00000000-0000-0000-0000-000000000007', 'T99', 'Mantan', 'tl_area', '{plat}', false);
select uji.harus_gagal($$update profil set area = '{}' where nik = 'T01'$$, 'check constraint');

\echo '== A. Hak akses'
set role anon;
select uji.harus_gagal('select count(*) from public.jo', 'permission denied');
select uji.harus_gagal($$select public.scan_jo('X', 'plat', 'cek')$$, 'permission denied');
reset role;
set role authenticated;
select uji.sebagai('lihat');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-S'))$$, 'tidak boleh');
select uji.cek((select count(*) from mesin) = 10, 'peran lihat bisa membaca');
select uji.sebagai('');
select uji.cek((select count(*) from mesin) = 0, 'tanpa akun terdaftar tidak bisa membaca');
select uji.harus_gagal($$select public.scan_jo('X', 'plat', 'cek')$$, 'belum terdaftar');
select uji.sebagai('nonaktif');
select uji.harus_gagal($$select public.scan_jo('X', 'plat', 'cek')$$, 'tidak aktif');
select uji.sebagai('admin');
select uji.harus_gagal($$update public.langkah set status = 'selesai'$$, 'permission denied');
select uji.harus_gagal($$insert into public.scan_event (kode, area, aksi, oleh) values ('X', 'plat', 'cek', auth.uid())$$, 'permission denied');
select uji.harus_gagal($$select public.jalankan_scan(null, null, 'plat', 'serah', null, 1, 0)$$, 'permission denied');
select uji.harus_gagal('select nik from public.profil', 'permission denied');
select uji.harus_gagal('truncate public.scan_event', 'permission denied');
select uji.harus_gagal($$select public.atur_penting('X', true)$$, 'tidak boleh');

\echo '== B. Input JO'
select uji.cek(buat_jo(uji.jo('jo-a')) = 'JO-A', 'No. JO huruf besar');
select uji.cek((select kode_qr ~ '^[A-HJ-NP-Z2-9]{6}$' from jo where no_jo = 'JO-A'), 'kode QR dibuat server');
select uji.cek((select string_agg(proses, '>' order by urut) from langkah where no_jo = 'JO-A') = 'Plat>Flexo>Slitting>Hot Cut>QC>Gudang', 'Gudang ditambahkan');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-A'))$$, 'sudah ada');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B', '["Flexo","QC"]', -1))$$, 'sudah lewat');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B') || '{"qty": 0}')$$, 'Qty');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B') || '{"customer": " "}')$$, 'Customer');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B', '[]'))$$, 'minimal satu');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B') || '{"rute": "Flexo"}')$$, 'minimal satu');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B', '["Emboss","QC"]'))$$, 'tidak dikenal');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B', '[null,"QC"]'))$$, 'tidak dikenal');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B', '["Flexo","Plat","QC"]'))$$, 'awal rute');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B', '["Gudang","QC"]'))$$, 'otomatis');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B', '["Flexo"]'))$$, 'diakhiri QC');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-B') || '{"dokumen": {"file_pdf": "../x.pdf"}}')$$, 'path file PDF');
select buat_jo(uji.jo('JO-PDF', '["Woven","QC"]') || '{"dokumen": {"no_po": "PO-1", "tgl_jo": "2026-12-17", "rincian": [{"kode": "F1", "nama": "S", "ukuran": "15 X 84", "qty": 10}, {"kode": "F2", "nama": "M", "qty": null}], "material": [{"kode": "M1", "nama": "Nylon", "jumlah": 1.5, "satuan": "m"}]}}');
select uji.cek((select jumlah from jo_material where no_jo = 'JO-PDF') = 1.5, 'material PDF tersimpan');
select uji.cek((select string_agg(kode || coalesce(qty::text, '?'), ',' order by urut) from jo_item where no_jo = 'JO-PDF') = 'F110,F2?', 'rincian ukuran tersimpan');

\echo '== C. Scan TERIMA & SERAH'
select atur_kesiapan('JO-A', 'material', false);
select uji.sebagai('tl_plat_cetak');
select uji.tolak('kurang: Material\)', 'JO-A', 'plat', 'terima');
select uji.sebagai('admin');
select atur_kesiapan('JO-A', 'material', true);
select uji.tolak('tidak berhak', 'JO-A', 'plat', 'terima');
select uji.sebagai('tl_finishing');
select uji.tolak('tidak berhak', 'JO-A', 'plat', 'terima');
select uji.sebagai('tl_plat_cetak');
select uji.tolak('tidak ditemukan', 'ZZZZZZ', 'plat', 'terima');
select uji.tolak('SERAH tidak berlaku', 'JO-A', 'plat', 'serah');
select uji.tolak('menunggu diterima di Plat', 'JO-A', 'cetak', 'cek');
select uji.ok((select kode_qr from jo where no_jo = 'JO-A'), 'plat', 'terima');
select uji.cek(scan_jo('JO-A', 'plat', 'terima', 1) ->> 'duplikat' = 'true', 'scan ganda dihitung sekali');
select uji.cek((select count(*) from scan_event where no_jo = 'JO-A' and aksi = 'terima' and not ditolak) = 1, 'hanya satu catatan TERIMA');
select uji.tolak('belum di-scan SERAH', 'JO-A', 'cetak', 'terima');
select uji.sebagai('admin');
select uji.harus_gagal($$select public.atur_kesiapan('JO-A', 'material', false)$$, 'sudah mulai');
select uji.sebagai('tl_plat_cetak');
select uji.ok('JO-A', 'plat', 'serah');
select uji.cek((select siap_plat from jo where no_jo = 'JO-A'), 'SERAH Plat menandai plat siap');
select uji.ok('JO-A', 'cetak', 'terima');
select uji.tolak('Pilih mesin yang dipakai', 'JO-A', 'cetak', 'serah', 1000, 0);
select uji.tolak('Pilih mesin untuk', 'JO-A', 'cetak', 'mesin', null, null, '{laser-1}');
select uji.tolak('Pilih mesin untuk', 'JO-A', 'cetak', 'mesin');
select uji.ok('JO-A', 'cetak', 'mesin', null, null, '{flexo-2,flexo-1,flexo-2}');
select uji.cek((select mesin_ids = '{flexo-1,flexo-2}' from langkah where no_jo = 'JO-A' and urut = 2), 'boleh beberapa mesin');
select uji.tolak('melebihi qty diterima 1000 \+ toleransi 5%\.', 'JO-A', 'cetak', 'serah', 1050, 1);
select uji.tolak('melebihi', 'JO-A', 'cetak', 'serah', 2147483647, 2147483647);
select uji.tolak('lebih dari 0', 'JO-A', 'cetak', 'serah', 0, 0);
select uji.tolak('Reject', 'JO-A', 'cetak', 'serah', 900, null);
select uji.ok('JO-A', 'cetak', 'serah', 980, 20);
select uji.sebagai('tl_finishing');
select uji.ok('JO-A', 'finishing', 'terima');
select uji.cek((select mesin_ids = '{slitting-1}' from langkah where no_jo = 'JO-A' and urut = 3), 'mesin tunggal terisi otomatis');
select uji.tolak('diterima 980', 'JO-A', 'finishing', 'serah', 1029, 1);
select uji.ok('JO-A', 'finishing', 'serah', 1029, 0);
select uji.cek(scan_jo('JO-A', 'finishing', 'serah', 3, null, 1029, 0) ->> 'duplikat' = 'true', 'SERAH ganda dihitung sekali');
select uji.ok('JO-A', 'finishing', 'terima');
select uji.cek(scan_jo('JO-A', 'finishing', 'serah', 3, null, 1000, 0) ->> 'pesan' ~ 'pindah langkah', 'layar basi ditolak');
select uji.cek((select status = 'dikerjakan' from langkah where no_jo = 'JO-A' and urut = 4), 'Hot Cut tidak ikut selesai');
select uji.harus_gagal($$select public.scan_jo('JO-A', 'finishing', 'serah', null, null, 1000, 0)$$, 'Nomor langkah');
select uji.ok('JO-A', 'finishing', 'serah', 970, 10);
select uji.sebagai('master');
select uji.ok('JO-A', 'qc', 'terima');
select uji.ok('JO-A', 'qc', 'serah', 960, 10);
select uji.ok('JO-A', 'gudang', 'terima');
select uji.ok('JO-A', 'gudang', 'serah', 960, 0);
select uji.cek((select terkirim_at is not null from jo where no_jo = 'JO-A'), 'SERAH Gudang = terkirim');
select uji.tolak('sudah dikirim', 'JO-A', 'gudang', 'terima');
select uji.sebagai('tl_plat_cetak');
select uji.tolak('kurang: Plat/film', 'JO-PDF', 'cetak', 'terima');

\echo '== D. Log, prioritas, master'
do $$
declare n bigint;
begin
  select count(*) into n from scan_event;
  perform scan_jo('JO-PDF', 'cetak', 'terima', 1);
  if (select count(*) from scan_event) <> n then raise exception 'UJI GAGAL: penolakan yang sama dicatat berulang'; end if;
end $$;
select uji.sebagai('ppic');
select atur_penting('JO-PDF', true);
select uji.cek((select penting_ppic from jo where no_jo = 'JO-PDF'), 'keputusan PPIC tersimpan');
select uji.harus_gagal($$select public.atur_penting('JO-A', true)$$, 'sudah dikirim');
update pengaturan set toleransi_qty_persen = 50;
select uji.cek((select toleransi_qty_persen from pengaturan) = 5, 'hanya master yang mengubah pengaturan');
select uji.sebagai('master');
update pengaturan set toleransi_qty_persen = 3;
select uji.cek((select toleransi_qty_persen from pengaturan) = 3, 'master mengubah pengaturan');
select uji.harus_gagal($$update public.pengaturan set zona_waktu = 'Mars/Olympus'$$, 'zona waktu');
select uji.harus_gagal($$delete from public.mesin where id = 'laser-1'$$, 'permission denied');
reset role;
create function public.fungsi_baru() returns int language sql as 'select 1';
select uji.cek(not has_function_privilege('anon', 'public.fungsi_baru()', 'execute'), 'fungsi baru tertutup secara bawaan');
drop function public.fungsi_baru();
select uji.harus_gagal('update public.scan_event set alasan = null', 'tidak boleh diubah');
select uji.harus_gagal('delete from public.scan_event', 'tidak boleh diubah');
select uji.harus_gagal('truncate public.scan_event', 'tidak boleh diubah');
\echo 'SEMUA UJI LULUS'
