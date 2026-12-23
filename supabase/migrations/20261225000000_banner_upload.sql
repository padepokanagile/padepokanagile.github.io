-- Tempat gambar banner training. Bucket publik, jadi gambarnya bisa dilihat semua orang lewat URL-nya.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('banners', 'banners', true, 2097152, array['image/jpeg']);

create policy "Admin melihat berkas banner" on storage.objects for select to authenticated
  using (bucket_id = 'banners' and (select public.is_admin()));
create policy "Admin mengunggah banner" on storage.objects for insert to authenticated
  with check (bucket_id = 'banners' and (select public.is_admin()));
create policy "Admin menghapus banner" on storage.objects for delete to authenticated
  using (bucket_id = 'banners' and (select public.is_admin()));
