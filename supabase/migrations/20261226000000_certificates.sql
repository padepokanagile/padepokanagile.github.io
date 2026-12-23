-- Sertifikat kehadiran. Pengajar mencatat siapa yang hadir; setiap peserta yang hadir mendapat satu sertifikat.
create table public.certificates (
  id uuid primary key default gen_random_uuid(), -- juga menjadi tautan publiknya
  serial_no int generated always as identity, -- nomor urut di sertifikat
  class_id uuid references public.classes(id) on delete set null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  -- Disalin saat terbit, supaya isi sertifikat tidak berubah kalau profil atau training-nya diubah.
  recipient_name text not null,
  training_title text not null,
  duration_minutes int not null,
  held_at timestamptz not null,
  teacher_name text not null,
  comment text check (comment is null or length(comment) <= 300),
  is_hidden boolean not null default false, -- pemilik menyembunyikannya dari profil publik; tautannya tetap berlaku
  issued_at timestamptz not null default now(),
  unique (class_id, user_id)
);
create index certificates_user_idx on public.certificates (user_id);

alter table public.certificates enable row level security;
revoke all on public.certificates from anon, authenticated;
grant all on public.certificates to service_role;
grant select, update (is_hidden) on public.certificates to authenticated;
create policy "Sertifikat untuk pemilik, pengajar, admin" on public.certificates for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select public.is_admin())
    or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = (select auth.uid()))
  );
create policy "Pemilik menyembunyikan sertifikatnya" on public.certificates for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- p_rows: [{"user_id": "...", "attended": true, "comment": "..."}]. Peserta yang tidak disebut tidak berubah.
create function public.save_attendance(p_class uuid, p_rows jsonb) returns void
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
  insert into public.certificates (class_id, user_id, recipient_name, training_title, duration_minutes, held_at, teacher_name, comment)
  select distinct on (o.buyer_id) c.id, o.buyer_id, coalesce(nullif(trim(b.full_name), ''), 'Peserta'), t.title, t.duration_minutes, c.starts_at,
    p.full_name, nullif(trim(r.comment), '')
  from jsonb_to_recordset(p_rows) as r(user_id uuid, attended boolean, comment text)
  join public.orders o on o.class_id = p_class and o.buyer_id = r.user_id and o.status = 'paid'
  join public.profiles b on b.id = o.buyer_id
  join public.classes c on c.id = o.class_id
  join public.trainings t on t.id = c.training_id
  join public.profiles p on p.id = c.teacher_id
  where r.attended and not exists (select 1 from public.certificates s where s.class_id = p_class and s.user_id = o.buyer_id)
  on conflict (class_id, user_id) do nothing;
end $$;

-- Siapa pun yang memegang tautannya bisa membuka sertifikat. Daftarnya sendiri tidak bisa ditelusuri.
create function public.get_certificate(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'serial_no', s.serial_no, 'recipient_name', s.recipient_name, 'training_title', s.training_title, 'duration_minutes', s.duration_minutes,
    'held_at', s.held_at, 'teacher_name', s.teacher_name, 'comment', s.comment, 'issued_at', s.issued_at,
    'profile_id', case when s.is_hidden then null else s.user_id end)
  from public.certificates s where s.id = p_id
$$;

-- Profil publik hanya ada untuk pengajar yang kelasnya dibuka dan pemilik sertifikat yang ditampilkan.
create function public.get_profile(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'full_name', p.full_name, 'avatar_url', p.avatar_url, 'headline', p.headline, 'bio', p.bio, 'linkedin_url', p.linkedin_url,
    'certificates', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'training_title', s.training_title, 'held_at', s.held_at, 'teacher_name', s.teacher_name) order by s.held_at desc)
      from public.certificates s where s.user_id = p.id and not s.is_hidden), '[]'::jsonb))
  from public.profiles p
  where p.id = p_id and (
    exists (select 1 from public.certificates s where s.user_id = p.id and not s.is_hidden)
    or exists (select 1 from public.classes c where c.teacher_id = p.id and c.status = 'open'))
$$;

revoke execute on function public.save_attendance(uuid, jsonb), public.get_certificate(uuid), public.get_profile(uuid) from public, anon, authenticated;
grant execute on function public.save_attendance(uuid, jsonb) to authenticated;
grant execute on function public.get_certificate(uuid), public.get_profile(uuid) to anon, authenticated;
