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
    when 'tl' then '00000000-0000-0000-0000-000000000002'
    when 'op1' then '00000000-0000-0000-0000-000000000003'
    when 'op2' then '00000000-0000-0000-0000-000000000004'
    when 'gudang' then '00000000-0000-0000-0000-000000000005'
    when 'sales' then '00000000-0000-0000-0000-000000000006'
    when 'nonaktif' then '00000000-0000-0000-0000-000000000007'
    else '' end, false);
$$;

/** Isi buat_jo: alur <mesin pertama> → Hot Cut → QC. */
create function uji.jo(p_no text, p_hari int, p_penting boolean, p_siap boolean default true, p_mesin text default 'flexo-1')
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'no_jo', p_no, 'no_so', 'SO-' || p_no, 'customer', 'Customer A', 'item', 'Label', 'qty', 1000,
    'tgl_kirim', (public.hari_ini() + p_hari)::text, 'penting_sales', p_penting,
    'siap_material', p_siap, 'siap_plat', p_siap, 'siap_sampel', p_siap,
    'langkah', jsonb_build_array(
      jsonb_build_object('proses', 'Flexo', 'mesin_id', p_mesin),
      jsonb_build_object('proses', 'Hot Cut', 'mesin_id', 'hotcut-1'),
      jsonb_build_object('proses', 'QC', 'mesin_id', 'qc-1')))
$$;

create function uji.antrean(p_mesin text) returns text language sql stable as $$
  select string_agg(no_jo, ',' order by posisi) from public.antrean_mesin(p_mesin)
$$;

grant execute on all functions in schema uji to anon, authenticated;

-- ------------------------------------------------------------ pengguna
insert into auth.users (id) select ('00000000-0000-0000-0000-00000000000' || n)::uuid from generate_series(1, 7) n;
insert into profil (id, nik, nama, peran, aktif) values
  ('00000000-0000-0000-0000-000000000001', 'A01', 'Admin PPIC', 'admin_ppic', true),
  ('00000000-0000-0000-0000-000000000002', 'T01', 'TL PPIC', 'tl_ppic', true),
  ('00000000-0000-0000-0000-000000000003', 'O01', 'Andi', 'operator', true),
  ('00000000-0000-0000-0000-000000000004', 'O02', 'Budi', 'operator', true),
  ('00000000-0000-0000-0000-000000000005', 'G01', 'Gudang', 'gudang', true),
  ('00000000-0000-0000-0000-000000000006', 'S01', 'Sales', 'sales', true),
  ('00000000-0000-0000-0000-000000000007', 'O99', 'Mantan', 'operator', false);

\echo '== A. Hak akses'
set role anon;
select uji.harus_gagal('select count(*) from public.jo', 'permission denied');
reset role;

set role authenticated;
select uji.sebagai('sales');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-S', 20, false))$$, 'tidak boleh');
select uji.cek((select count(*) from mesin) = 10, 'sales bisa membaca master mesin');

select uji.sebagai('');
select uji.cek((select count(*) from mesin) = 0, 'tanpa akun terdaftar tidak bisa membaca apa pun');

select uji.sebagai('admin');
select uji.harus_gagal($$insert into jo (no_jo, no_so, customer, item, qty, tgl_kirim) values ('JO-X', 'S', 'C', 'I', 1, current_date)$$, 'permission denied');
select uji.harus_gagal($$select public.scan_gudang(null::jo, 'kirim', null)$$, 'permission denied');
select uji.harus_gagal($$select public.simpan_antrean('flexo-1', '{}', current_date, true, null)$$, 'permission denied');

\echo '== B. Input JO'
select uji.cek(buat_jo(uji.jo('jo-a', 20, false, false)) = 'JO-A', 'No. JO disimpan huruf besar');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-A', 20, false))$$, 'sudah ada');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-L', -1, false))$$, 'sudah lewat');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-Q', 5, false) || '{"qty": 0}')$$, 'Qty');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-N', 5, false) || '{"customer": "  "}')$$, 'Customer wajib');
select uji.harus_gagal(
  $$select public.buat_jo(uji.jo('JO-T', 5, false) || '{"langkah": [{"proses": "Flexo", "mesin_id": "flexo-1"}]}')$$,
  'diakhiri QC');
select uji.harus_gagal(
  $$select public.buat_jo(uji.jo('JO-M', 5, false) || '{"langkah": [{"proses": "Flexo", "mesin_id": "hotcut-1"}, {"proses": "QC", "mesin_id": "qc-1"}]}')$$,
  'mesin yang sesuai');
select buat_jo(uji.jo('JO-PDF', 10, true) || jsonb_build_object('dokumen', jsonb_build_object(
  'no_po', '001/ABC/JAN/26', 'kode_item', 'FG00000001', 'catatan', 'URGENT KIRIM', 'tgl_jo', hari_ini()::text,
  'nama_file', 'contoh-jo.pdf',
  'material', jsonb_build_array(
    jsonb_build_object('kode', 'SF00000001', 'nama', 'Nylon Tafeta', 'jumlah', 497.636, 'satuan', 'Meter'),
    jsonb_build_object('kode', 'CTR109', 'nama', 'Konter Cylinder', 'jumlah', 2289.1256, 'satuan', 'REPEAT')))));
select uji.cek((select no_po from jo where no_jo = 'JO-PDF') = '001/ABC/JAN/26', 'data PDF tersimpan');
select uji.cek((select count(*) from jo_material where no_jo = 'JO-PDF') = 2, 'material PDF tersimpan');
select uji.cek((select string_agg(proses, '>' order by urut) from langkah where no_jo = 'JO-A') = 'Flexo>Hot Cut>QC', 'alur tersimpan');

\echo '== C. Kesiapan & scan'
select uji.sebagai('op1');
select uji.harus_gagal($$select public.scan_aksi('JO-A', 'flexo-1', 'mulai')$$, 'belum siap');
select uji.harus_gagal($$select public.atur_kesiapan('JO-A', 'material', true)$$, 'tidak boleh');
select uji.sebagai('admin');
select atur_kesiapan('JO-A', k, true) from unnest(array['material', 'plat', 'sampel']) k;
select uji.harus_gagal($$select public.atur_kesiapan('JO-A', 'lain', true)$$, 'tidak dikenal');

select uji.sebagai('nonaktif');
select uji.harus_gagal($$select public.scan_aksi('JO-A', 'flexo-1', 'mulai')$$, 'tidak aktif');

select uji.sebagai('op1');
select uji.harus_gagal($$select public.scan_aksi('JO-A', 'hotcut-1', 'mulai')$$, 'belum boleh pindah');
select uji.harus_gagal($$select public.scan_aksi('JO-A', 'mesin-x', 'mulai')$$, 'tidak dikenal');
select uji.harus_gagal($$select public.scan_aksi('JO-ZZ', 'flexo-1', 'mulai')$$, 'tidak ditemukan');
-- JO-PDF (P1) lebih dulu di antrean Flexo 1 daripada JO-A (P4)
select uji.harus_gagal($$select public.scan_aksi('JO-A', 'flexo-1', 'mulai')$$, 'Bukan giliran JO-A. Giliran berikutnya: JO-PDF');
select scan_aksi('JO-PDF', 'flexo-1', 'mulai');
select uji.sebagai('admin');
select uji.harus_gagal($$select public.atur_kesiapan('JO-PDF', 'plat', false)$$, 'sudah mulai');

select uji.sebagai('op2');
select uji.harus_gagal($$select public.scan_aksi('JO-A', 'flexo-1', 'mulai')$$, 'masih memproses JO-PDF');
select uji.harus_gagal($$select public.scan_aksi('JO-PDF', 'flexo-1', 'lanjut')$$, 'tidak berlaku');
select uji.harus_gagal($$select public.scan_aksi('JO-PDF', 'flexo-1', 'berhenti')$$, 'alasan');
select scan_aksi('JO-PDF', 'flexo-1', 'berhenti', 'Mesin rusak');
select uji.cek((select status = 'berhenti' and alasan_berhenti = 'Mesin rusak' from langkah where no_jo = 'JO-PDF' and urut = 1), 'status berhenti');
select scan_aksi('JO-PDF', 'flexo-1', 'lanjut');
select uji.harus_gagal($$select public.scan_aksi('JO-PDF', 'flexo-1', 'selesai', null, 0, 0)$$, 'Hasil baik');
select uji.harus_gagal($$select public.scan_aksi('JO-PDF', 'flexo-1', 'selesai', null, 900, -1)$$, 'Reject');
select scan_aksi('JO-PDF', 'flexo-1', 'selesai', null, 950, 50);
select uji.cek((select status = 'selesai' and qty_baik = 950 and operator_id = auth.uid() from langkah where no_jo = 'JO-PDF' and urut = 1), 'Flexo selesai dengan qty');

-- update langsung ke tabel ditolak (hanya lewat RPC)
select uji.harus_gagal($$update public.langkah set status = 'selesai' where no_jo = 'JO-PDF' and urut = 2$$, 'permission denied');
select uji.cek((select status = 'menunggu' from langkah where no_jo = 'JO-PDF' and urut = 2), 'data langkah tidak berubah');

select uji.sebagai('gudang');
select uji.harus_gagal($$select public.scan_aksi('JO-PDF', 'gudang', 'kirim')$$, 'belum lolos semua proses');
select uji.harus_gagal($$select public.scan_aksi('JO-PDF', 'flexo-1', 'mulai')$$, 'tidak boleh');

select uji.sebagai('op1');
select uji.harus_gagal($$select public.scan_aksi('JO-PDF', 'gudang', 'kirim')$$, 'tidak boleh');
select scan_aksi('JO-PDF', 'hotcut-1', 'mulai');
select scan_aksi('JO-PDF', 'hotcut-1', 'selesai', null, 940, 10);
select scan_aksi('JO-PDF', 'qc-1', 'mulai');
select scan_aksi('JO-PDF', 'qc-1', 'selesai', null, 930, 10);
select uji.harus_gagal($$select public.scan_aksi('JO-PDF', 'qc-1', 'mulai')$$, 'sudah selesai. Bawa ke gudang');

select uji.sebagai('gudang');
select scan_aksi('JO-PDF', 'gudang', 'kirim');
select uji.cek((select terkirim_at is not null from jo where no_jo = 'JO-PDF'), 'JO terkirim');
select uji.harus_gagal($$select public.scan_aksi('JO-PDF', 'gudang', 'kirim')$$, 'sudah dikirim');
select uji.cek((select count(*) from riwayat_scan where no_jo = 'JO-PDF') = 9, 'riwayat scan lengkap (9 baris)');
select uji.cek((select akumulasi_ms >= 0 from langkah where no_jo = 'JO-PDF' and urut = 1), 'durasi tercatat');

\echo '== D. Antrean & prioritas'
select uji.sebagai('admin');
select buat_jo(uji.jo('Q-P4', 30, false, true, 'flexo-2'));
select buat_jo(uji.jo('Q-P3', 3, false, true, 'flexo-2'));
select buat_jo(uji.jo('Q-P2', 30, true, true, 'flexo-2'));
select buat_jo(uji.jo('Q-P1A', 2, true, true, 'flexo-2'));
select buat_jo(uji.jo('Q-P1B', 5, true, true, 'flexo-2'));
select uji.cek(uji.antrean('flexo-2') = 'Q-P1A,Q-P1B,Q-P2,Q-P3,Q-P4', 'urutan otomatis P1→P4 lalu tanggal kirim');
select uji.cek((select prioritas from antrean_mesin('flexo-2') where no_jo = 'Q-P3') = 'P3', 'mendesak saja = P3');

select uji.sebagai('op1');
select uji.harus_gagal($$select public.scan_aksi('Q-P2', 'flexo-2', 'mulai')$$, 'Bukan giliran');
select uji.harus_gagal($$select public.ubah_urutan('flexo-2', '{Q-P1B,Q-P1A,Q-P4,Q-P2,Q-P3}', 'Customer minta')$$, 'tidak boleh');

select uji.sebagai('tl');
select uji.harus_gagal($$select public.ubah_urutan('flexo-2', '{Q-P1B,Q-P1A,Q-P4,Q-P2,Q-P3}', 'ok')$$, 'minimal 5');
select uji.harus_gagal($$select public.ubah_urutan('flexo-2', '{Q-P1A,Q-P1B,Q-P2,Q-P3,Q-P4}', 'Customer minta')$$, 'belum diubah');
select uji.harus_gagal($$select public.ubah_urutan('flexo-2', '{Q-P1B,Q-P1A}', 'Customer minta')$$, 'sudah berubah');
select ubah_urutan('flexo-2', '{Q-P1B,Q-P1A,Q-P4,Q-P2,Q-P3}', 'Customer minta');
select uji.cek(uji.antrean('flexo-2') = 'Q-P1B,Q-P1A,Q-P4,Q-P2,Q-P3', 'urutan manual berlaku');
select uji.cek((select count(*) from log_urutan where mesin_id = 'flexo-2') = 1, 'ubah urutan tercatat');

select uji.sebagai('admin');
select buat_jo(uji.jo('Q-P1C', 1, true, true, 'flexo-2'));
select buat_jo(uji.jo('Q-P4B', 40, false, true, 'flexo-2'));
select uji.cek(uji.antrean('flexo-2') = 'Q-P1B,Q-P1A,Q-P1C,Q-P4,Q-P2,Q-P3,Q-P4B', 'P1 baru menyela setelah P1 lama; JO baru lain di belakang');

select uji.sebagai('tl');
select atur_penting_tl('Q-P3', true);
select uji.cek(uji.antrean('flexo-2') = 'Q-P1B,Q-P1A,Q-P1C,Q-P3,Q-P4,Q-P2,Q-P4B', 'JO yang naik jadi P1 ikut menyela');
select tetapkan_jadwal('flexo-2');
select uji.cek((select ditetapkan_oleh is not null and diubah_manual from antrean_tersimpan where mesin_id = 'flexo-2'), 'jadwal ditetapkan, tanda manual tetap');
select uji.cek(uji.antrean('flexo-2') = 'Q-P1B,Q-P1A,Q-P1C,Q-P3,Q-P4,Q-P2,Q-P4B', 'menetapkan tidak mengubah urutan');
select uji.cek((select count(*) from v_antrean where mesin_id = 'flexo-2') = 7, 'view antrean terbaca');

select uji.sebagai('op2');
select scan_aksi('Q-P1B', 'flexo-2', 'mulai');
select uji.cek(uji.antrean('flexo-2') = 'Q-P1A,Q-P1C,Q-P3,Q-P4,Q-P2,Q-P4B', 'JO yang jalan keluar dari antrean');

\echo '== E. Pengamanan tambahan'
select uji.sebagai('admin');
select uji.harus_gagal('truncate public.riwayat_scan', 'permission denied');
select uji.harus_gagal($$delete from public.mesin where id = 'laser-1'$$, 'permission denied');
select uji.harus_gagal($$delete from public.jo where no_jo = 'JO-A'$$, 'permission denied');
select uji.harus_gagal('select nik from public.profil', 'permission denied');
select uji.cek((select count(*) from profil where nama = 'Andi') = 1, 'nama pengguna tetap terbaca');
-- mesin dinonaktifkan saat masih memegang JO: JO tetap bisa diselesaikan, tapi tidak bisa MULAI baru
update mesin set aktif = false where id = 'flexo-2';
select uji.sebagai('op2');
select scan_aksi('Q-P1B', 'flexo-2', 'selesai', null, 900, 0);
select uji.harus_gagal($$select public.scan_aksi('Q-P1A', 'flexo-2', 'mulai')$$, 'nonaktif');
select uji.sebagai('tl');
select uji.harus_gagal($$update public.pengaturan set zona_waktu = 'Mars/Olympus'$$, 'zona waktu');
update pengaturan set ambang_mendesak_hari = 5;
select uji.cek((select ambang_mendesak_hari from pengaturan) = 5, 'TL bisa mengubah pengaturan');
select uji.harus_gagal($$select public.ubah_urutan(null, null, 'Customer minta')$$, 'wajib');
select uji.sebagai('admin');
update pengaturan set ambang_mendesak_hari = 1;
select uji.cek((select ambang_mendesak_hari from pengaturan) = 5, 'admin tidak bisa mengubah pengaturan (hanya TL)');
select uji.harus_gagal($$select public.buat_jo(uji.jo('JO-F', 5, false) || '{"dokumen": {"file_pdf": "../rahasia.pdf"}}')$$, 'path file PDF');

reset role;
\echo 'SEMUA UJI LULUS'
