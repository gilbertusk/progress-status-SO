-- Master data awal (sama dengan js/data.js). Kapasitas = angka contoh, ganti dengan angka pabrik.

insert into proses (nama, tahap, urut) values
  ('Plat', 'plat', 0),
  ('Woven', 'cetak', 1),
  ('Flexo', 'cetak', 2),
  ('Screen', 'cetak', 3),
  ('DTF', 'cetak', 4),
  ('Hang Tag', 'cetak', 5),
  ('Slitting', 'finishing', 6),
  ('Hot Cut', 'finishing', 7),
  ('Laser', 'finishing', 8),
  ('Centre Fold', 'finishing', 9),
  ('Ultra Sonic', 'finishing', 10),
  ('QC', 'qc', 11),
  ('Gudang', 'gudang', 12)
on conflict (nama) do nothing;

insert into mesin (id, nama, proses, kapasitas_per_jam) values
  ('woven-1', 'Woven 1', 'Woven', 3000),
  ('flexo-1', 'Flexo 1', 'Flexo', 10000),
  ('flexo-2', 'Flexo 2', 'Flexo', 10000),
  ('screen-1', 'Screen 1', 'Screen', 4000),
  ('dtf-1', 'DTF 1', 'DTF', 2000),
  ('hangtag-1', 'Hang Tag 1', 'Hang Tag', 5000),
  ('slitting-1', 'Slitting 1', 'Slitting', 20000),
  ('hotcut-1', 'Hot Cut 1', 'Hot Cut', 15000),
  ('laser-1', 'Laser 1', 'Laser', 8000),
  ('qc-1', 'Meja QC 1', 'QC', 30000)
on conflict (id) do nothing;
