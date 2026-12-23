-- Product Owner tiap training: bertanggung jawab atas isinya, boleh mengajar kelasnya atau tidak.
alter table public.trainings add column owner_id uuid default auth.uid() references public.profiles(id);
update public.trainings t set owner_id = coalesce(t.created_by, (select p.id from public.profiles p where p.is_admin order by p.created_at limit 1));
alter table public.trainings alter column owner_id set not null;
create index trainings_owner_idx on public.trainings (owner_id);

create function public.owns_training() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trainings t where t.owner_id = auth.uid())
$$;
revoke execute on function public.owns_training() from public, anon;
grant execute on function public.owns_training() to authenticated;

create policy "Product Owner membaca trainingnya" on public.trainings for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "Product Owner mengubah trainingnya" on public.trainings for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- Product Owner hanya mengubah isi: judul, deskripsi, durasi, dan banner. Sisanya urusan admin.
create function public.guard_training_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and not public.is_admin()
    and to_jsonb(new) - array['title', 'description', 'duration_minutes', 'banner_url']
      is distinct from to_jsonb(old) - array['title', 'description', 'duration_minutes', 'banner_url'] then
    raise exception 'Product Owner hanya bisa mengubah judul, deskripsi, durasi, dan banner.';
  end if;
  return new;
end $$;
revoke execute on function public.guard_training_update() from public, anon, authenticated;
create trigger trainings_guard before update on public.trainings
  for each row execute function public.guard_training_update();

-- Banner: Product Owner mengunggah, dan hanya bisa menghapus unggahannya sendiri.
create policy "Product Owner mengunggah banner" on storage.objects for insert to authenticated
  with check (bucket_id = 'banners' and (select public.owns_training()));
create policy "Product Owner melihat unggahannya" on storage.objects for select to authenticated
  using (bucket_id = 'banners' and owner_id = (select auth.uid())::text);
create policy "Product Owner menghapus unggahannya" on storage.objects for delete to authenticated
  using (bucket_id = 'banners' and owner_id = (select auth.uid())::text);

-- Nama Product Owner di sertifikat, disalin saat terbit. Kosong kalau ia juga pengajar kelasnya.
alter table public.certificates add column owner_name text;

-- Tiga fungsi ini sama dengan sebelumnya, ditambah Product Owner.
create or replace function public.save_attendance(p_class uuid, p_rows jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_teacher uuid;
  v_started boolean;
begin
  select c.teacher_id, c.status = 'open' and c.starts_at <= now() into v_teacher, v_started
  from public.classes c where c.id = p_class;
  if v_teacher is null or auth.uid() is null or not (v_teacher = auth.uid() or public.is_admin()) then
    raise exception 'Hanya pengajar kelas ini yang boleh mencatat kehadiran.';
  end if;
  if not v_started then
    raise exception 'Kehadiran bisa dicatat setelah kelas dimulai.';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_rows) as r(comment text) where length(trim(r.comment)) > 300) then
    raise exception 'Komentar paling panjang 300 karakter.';
  end if;

  delete from public.certificates s
  using jsonb_to_recordset(p_rows) as r(user_id uuid, attended boolean)
  where s.class_id = p_class and s.user_id = r.user_id and r.attended is not true;

  update public.certificates s set comment = nullif(trim(r.comment), '')
  from jsonb_to_recordset(p_rows) as r(user_id uuid, attended boolean, comment text)
  where s.class_id = p_class and s.user_id = r.user_id and r.attended;

  -- Hanya yang belum punya sertifikat, supaya menyimpan ulang tidak menghabiskan nomor urut.
  insert into public.certificates (class_id, user_id, recipient_name, training_title, duration_minutes, held_at, teacher_name, owner_name, comment)
  select distinct on (o.buyer_id) c.id, o.buyer_id, coalesce(nullif(trim(b.full_name), ''), 'Peserta'), t.title, t.duration_minutes, c.starts_at,
    p.full_name, case when t.owner_id <> c.teacher_id then w.full_name end, nullif(trim(r.comment), '')
  from jsonb_to_recordset(p_rows) as r(user_id uuid, attended boolean, comment text)
  join public.orders o on o.class_id = p_class and o.buyer_id = r.user_id and o.status = 'paid'
  join public.profiles b on b.id = o.buyer_id
  join public.classes c on c.id = o.class_id
  join public.trainings t on t.id = c.training_id
  join public.profiles p on p.id = c.teacher_id
  join public.profiles w on w.id = t.owner_id
  where r.attended and not exists (select 1 from public.certificates s where s.class_id = p_class and s.user_id = o.buyer_id)
  on conflict (class_id, user_id) do nothing;
end $$;

create or replace function public.get_certificate(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'serial_no', s.serial_no, 'recipient_name', s.recipient_name, 'training_title', s.training_title, 'duration_minutes', s.duration_minutes,
    'held_at', s.held_at, 'teacher_name', s.teacher_name, 'owner_name', s.owner_name, 'comment', s.comment, 'issued_at', s.issued_at,
    'profile_id', case when s.is_hidden then null else s.user_id end)
  from public.certificates s where s.id = p_id
$$;

create or replace function public.get_profile(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'full_name', p.full_name, 'avatar_url', p.avatar_url, 'headline', p.headline, 'bio', p.bio, 'linkedin_url', p.linkedin_url,
    'certificates', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'training_title', s.training_title, 'held_at', s.held_at, 'teacher_name', s.teacher_name) order by s.held_at desc)
      from public.certificates s where s.user_id = p.id and not s.is_hidden), '[]'::jsonb))
  from public.profiles p
  where p.id = p_id and (
    exists (select 1 from public.certificates s where s.user_id = p.id and not s.is_hidden)
    or exists (select 1 from public.classes c where c.teacher_id = p.id and c.status = 'open')
    or exists (select 1 from public.trainings t where t.owner_id = p.id and t.is_published))
$$;
