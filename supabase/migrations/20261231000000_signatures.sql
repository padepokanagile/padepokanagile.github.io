-- Tanda tangan pengajar dan Product Owner untuk sertifikat. Dikirim pemiliknya, diperiksa admin.
-- image: yang sudah disetujui dan tercetak. draft: yang menunggu diperiksa. Mengirim yang baru tidak mencabut yang lama.
create table public.signatures (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  image text,
  draft text check (length(draft) <= 200000 and draft ~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$'),
  rejected boolean not null default false,
  submitted_at timestamptz not null default now()
);
alter table public.signatures enable row level security;
revoke all on public.signatures from anon, authenticated;
grant all on public.signatures to service_role;
grant select on public.signatures to authenticated;
create policy "Tanda tangan untuk pemilik dan admin" on public.signatures for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

create function public.submit_signature(p_image text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Silakan masuk dulu.'; end if;
  if p_image is null or length(p_image) > 200000 or p_image !~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$' then
    raise exception 'Gambar tanda tangan tidak valid.';
  end if;
  insert into public.signatures (user_id, draft) values (auth.uid(), p_image)
  on conflict (user_id) do update set draft = excluded.draft, rejected = false, submitted_at = clock_timestamp();
end $$;

-- p_submitted_at memastikan yang disetujui adalah gambar yang dilihat admin, bukan kiriman yang lebih baru.
create function public.review_signature(p_user uuid, p_submitted_at timestamptz, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Hanya admin yang boleh memeriksa tanda tangan.'; end if;
  update public.signatures set image = case when p_approve then draft else image end, draft = null, rejected = p_approve is not true
  where user_id = p_user and submitted_at = p_submitted_at and draft is not null;
  if not found then raise exception 'Tanda tangan ini sudah berubah. Muat ulang halaman, lalu periksa lagi.'; end if;
end $$;
revoke execute on function public.submit_signature(text), public.review_signature(uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.submit_signature(text), public.review_signature(uuid, timestamptz, boolean) to authenticated;

-- Mengajukan kelas butuh tanda tangan yang sudah dikirim; membukanya butuh yang sudah disetujui.
create function public.require_signature() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.signatures g where g.user_id = new.teacher_id and (g.image is not null or g.draft is not null)) then
      raise exception 'Kirim tanda tanganmu dulu sebelum mengajukan kelas.';
    end if;
  elsif new.status = 'open' and old.status <> 'open'
    and not exists (select 1 from public.signatures g where g.user_id = new.teacher_id and g.image is not null) then
    raise exception 'Setujui tanda tangan pengajarnya dulu.';
  end if;
  return new;
end $$;
revoke execute on function public.require_signature() from public, anon, authenticated;
create trigger classes_signature before insert or update on public.classes
  for each row execute function public.require_signature();

-- Pemilik nama di sertifikat, supaya tanda tangannya tetap milik orang yang sama walaupun Product Owner training diganti.
alter table public.certificates add column teacher_id uuid references public.profiles(id) on delete set null;
alter table public.certificates add column owner_id uuid references public.profiles(id) on delete set null;
update public.certificates s set teacher_id = c.teacher_id
from public.classes c join public.profiles p on p.id = c.teacher_id
where c.id = s.class_id and p.full_name = s.teacher_name;
update public.certificates s set owner_id = t.owner_id
from public.classes c join public.trainings t on t.id = c.training_id join public.profiles p on p.id = t.owner_id
where c.id = s.class_id and p.full_name = s.owner_name;

-- Dua fungsi ini sama dengan sebelumnya, ditambah pemilik dan gambar tanda tangannya.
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
  insert into public.certificates (class_id, user_id, recipient_name, training_title, duration_minutes, held_at, teacher_name, owner_name, teacher_id, owner_id, comment)
  select distinct on (o.buyer_id) c.id, o.buyer_id, coalesce(nullif(trim(b.full_name), ''), 'Peserta'), t.title, t.duration_minutes, c.starts_at,
    p.full_name, case when t.owner_id <> c.teacher_id then w.full_name end, c.teacher_id, case when t.owner_id <> c.teacher_id then t.owner_id end, nullif(trim(r.comment), '')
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
    'held_at', s.held_at, 'teacher_name', s.teacher_name, 'owner_name', s.owner_name, 'comment', s.comment,
    'teacher_signature', (select g.image from public.signatures g where g.user_id = s.teacher_id),
    'owner_signature', (select g.image from public.signatures g where g.user_id = s.owner_id), 'issued_at', s.issued_at,
    'profile_id', case when s.is_hidden then null else s.user_id end)
  from public.certificates s where s.id = p_id
$$;
