-- =====================================================================
-- Penyimpanan file PDF JO asli (Supabase Storage).
-- Bucket privat: hanya pengguna terdaftar yang bisa membuka,
-- hanya Admin/TL PPIC yang bisa mengunggah. File tidak bisa dihapus dari aplikasi.
-- Path yang disarankan: <tahun>/<No. JO>.pdf, disimpan di kolom jo.file_pdf.
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('jo-pdf', 'jo-pdf', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

create policy "jo-pdf: baca" on storage.objects for select to authenticated
  using (bucket_id = 'jo-pdf' and (select public.peran_saya()) is not null);

create policy "jo-pdf: unggah" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'jo-pdf'
    and (select public.peran_saya()) in ('admin_ppic', 'tl_ppic')
    and name ~ '^[0-9]{4}/[A-Za-z0-9._-]+\.pdf$'
    and name !~ '\.\.'
  );
