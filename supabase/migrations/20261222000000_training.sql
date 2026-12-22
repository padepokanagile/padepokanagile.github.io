-- Padepokan Agile: training, kelas, dan pesanan.
-- Jalankan sekali di proyek Supabase (SQL editor atau supabase db push).

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text not null default '',
  avatar_url text,
  -- Profil pengajar, ditulis sendiri dan terlihat oleh calon peserta.
  headline text check (headline is null or length(headline) <= 120),
  bio text check (bio is null or length(bio) <= 1200),
  linkedin_url text check (linkedin_url is null or linkedin_url ~* '^https://'),
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.trainings (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  description text not null default '',
  duration_minutes int not null default 90 check (duration_minutes > 0),
  price_idr int not null check (price_idr > 0),
  -- Produk Lynk.id dibuat manual di dasbor Lynk.id, lalu tautan dan judulnya disalin ke sini.
  lynk_url text check (lynk_url is null or lynk_url ~* '^https://'),
  lynk_title text,
  banner_url text check (banner_url is null or banner_url ~* '^(https://|/banners/)'),
  is_published boolean not null default false,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);
create unique index trainings_lynk_title_key on public.trainings (lower(trim(lynk_title)));

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  training_id uuid not null references public.trainings(id) on delete cascade,
  teacher_id uuid not null default auth.uid() references public.profiles(id),
  starts_at timestamptz not null,
  capacity int not null default 20 check (capacity > 0),
  status text not null default 'pending' check (status in ('pending','open','cancelled')),
  created_at timestamptz not null default now()
);
create index classes_training_idx on public.classes (training_id);
create index classes_teacher_idx on public.classes (teacher_id);

-- Tautan ruang online dipisah supaya hanya terlihat oleh pengajar, admin, dan peserta yang sudah lunas.
create table public.class_private (
  class_id uuid primary key references public.classes(id) on delete cascade,
  meeting_url text not null check (meeting_url ~* '^https://')
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  buyer_id uuid not null default auth.uid() references public.profiles(id),
  buyer_email text not null default '',
  amount_idr int not null default 0,
  status text not null default 'pending' check (status in ('pending','paid')),
  lynk_ref_id text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (class_id, buyer_id)
);
create index orders_buyer_idx on public.orders (buyer_id);

create table public.payment_events (
  id uuid primary key default gen_random_uuid(),
  message_id text not null unique,
  ref_id text,
  email text,
  item_titles text[] not null default '{}',
  grand_total int,
  payload jsonb not null,
  matched_order_id uuid references public.orders(id) on delete set null,
  resolved_at timestamptz, -- diisi admin setelah pembayaran yang tidak cocok ditangani manual
  created_at timestamptz not null default now()
);

-- Profil dibuat otomatis saat pengguna pertama kali masuk dengan Google.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()), false)
$$;

-- Kelas dan tautan ruangnya dibuat dalam satu transaksi. Aturan akses tetap berlaku (security invoker).
create function public.create_class(p_training uuid, p_starts_at timestamptz, p_capacity int, p_meeting_url text) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into public.classes (id, training_id, starts_at, capacity) values (v_id, p_training, p_starts_at, p_capacity);
  insert into public.class_private (class_id, meeting_url) values (v_id, trim(p_meeting_url));
  return v_id;
end $$;
revoke execute on function public.create_class(uuid, timestamptz, int, text) from public, anon;
grant execute on function public.create_class(uuid, timestamptz, int, text) to authenticated;

-- Isi pesanan tidak boleh ditentukan pembeli: harga diambil dari training, email dari sesi login.
create function public.prepare_order() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_capacity int;
  v_paid int;
  v_teacher uuid;
  v_open boolean;
begin
  select t.price_idr, c.capacity, c.teacher_id, c.status = 'open' and t.is_published and c.starts_at > now()
  into new.amount_idr, v_capacity, v_teacher, v_open
  from public.classes c join public.trainings t on t.id = c.training_id
  where c.id = new.class_id;
  if v_open is not true then
    raise exception 'Kelas ini tidak dibuka untuk pendaftaran.';
  end if;
  if auth.uid() is not null then
    if v_teacher = auth.uid() then
      raise exception 'Kamu pengajar kelas ini.';
    end if;
    new.buyer_id := auth.uid();
    new.buyer_email := coalesce(auth.jwt()->>'email', '');
    new.status := 'pending';
    new.paid_at := null;
    new.lynk_ref_id := null;
  end if;
  select count(*) into v_paid from public.orders o where o.class_id = new.class_id and o.status = 'paid';
  if v_paid >= v_capacity then
    raise exception 'Kelas sudah penuh';
  end if;
  return new;
end $$;
create trigger orders_prepare before insert on public.orders
  for each row execute function public.prepare_order();

-- Jumlah peserta lunas per kelas, untuk menampilkan sisa kursi tanpa membuka tabel pesanan.
create function public.class_paid_counts() returns table (class_id uuid, paid bigint)
language sql stable security definer set search_path = '' as $$
  select o.class_id, count(*) from public.orders o where o.status = 'paid' group by o.class_id
$$;

-- Peserta tetap melihat kelasnya (dan trainingnya) walaupun dibatalkan atau disembunyikan.
-- Security definer supaya kebijakan classes dan orders tidak saling memanggil tanpa henti.
create function public.has_order(p_class uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders o where o.class_id = p_class and o.buyer_id = auth.uid())
$$;
create function public.in_training(p_training uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.classes c left join public.orders o on o.class_id = c.id
    where c.training_id = p_training and (c.teacher_id = auth.uid() or o.buyer_id = auth.uid())
  )
$$;

-- Dipanggil Edge Function lynk-webhook: melunasi pesanan pending terbaru milik email itu untuk training berjudul sama.
create function public.apply_lynk_payment(p_event_id uuid, p_email text, p_title text, p_ref text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_order uuid;
begin
  select o.id into v_order
  from public.orders o
  join public.classes c on c.id = o.class_id
  join public.trainings t on t.id = c.training_id
  where o.status = 'pending'
    and c.status = 'open'
    and c.starts_at + make_interval(mins => t.duration_minutes) > now()
    and lower(o.buyer_email) = lower(trim(p_email))
    and lower(trim(t.lynk_title)) = lower(trim(p_title))
  order by o.created_at desc
  limit 1
  for update of o;
  if v_order is null then return null; end if;
  update public.orders set status = 'paid', paid_at = now(), lynk_ref_id = p_ref where id = v_order;
  update public.payment_events set matched_order_id = v_order where id = p_event_id;
  return v_order;
end $$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.prepare_order() from public, anon, authenticated;
revoke execute on function public.apply_lynk_payment(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.apply_lynk_payment(uuid, text, text, text) to service_role;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.class_paid_counts() to anon, authenticated;

alter table public.profiles enable row level security;
alter table public.trainings enable row level security;
alter table public.classes enable row level security;
alter table public.class_private enable row level security;
alter table public.orders enable row level security;
alter table public.payment_events enable row level security;

-- Mulai dari nol, supaya hak akses tidak bergantung pada bawaan proyek Supabase.
revoke all on public.profiles, public.trainings, public.classes, public.class_private, public.orders, public.payment_events from anon, authenticated;
grant all on public.profiles, public.trainings, public.classes, public.class_private, public.orders, public.payment_events to service_role;
grant select on public.profiles, public.trainings, public.classes to anon, authenticated;
grant select on public.class_private, public.orders, public.payment_events to authenticated;
grant insert, update, delete on public.trainings to authenticated;
-- Kelas yang sudah diajukan hanya bisa berubah statusnya; jadwal dan training-nya tetap.
grant insert, update (status) on public.classes to authenticated;
grant insert, update on public.class_private to authenticated;
grant update (resolved_at) on public.payment_events to authenticated;
grant insert, update, delete on public.orders to authenticated;
grant update (full_name, headline, bio, linkedin_url) on public.profiles to authenticated;

create policy "Profil bisa dibaca semua orang" on public.profiles for select using (true);
create policy "Ubah profil sendiri" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "Training terbit bisa dibaca" on public.trainings for select
  using (is_published or (select public.is_admin()) or public.in_training(id));
create policy "Admin menambah training" on public.trainings for insert to authenticated
  with check ((select public.is_admin()));
create policy "Admin mengubah training" on public.trainings for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admin menghapus training" on public.trainings for delete to authenticated
  using ((select public.is_admin()));

create policy "Kelas dibuka bisa dibaca" on public.classes for select
  using (status = 'open' or teacher_id = (select auth.uid()) or (select public.is_admin()) or public.has_order(id));
-- Kelas baru selalu menunggu persetujuan admin.
create policy "Pengguna mengajukan kelas" on public.classes for insert to authenticated
  with check (
    teacher_id = (select auth.uid()) and status = 'pending' and starts_at > now()
    and exists (select 1 from public.trainings t where t.id = training_id and t.is_published)
  );
-- Pengajar hanya boleh mengubah kelasnya tanpa membukanya sendiri.
create policy "Pengajar mengubah kelasnya" on public.classes for update to authenticated
  using (teacher_id = (select auth.uid()))
  with check (teacher_id = (select auth.uid()) and status in ('pending','cancelled'));
create policy "Admin mengubah kelas" on public.classes for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()) and (status <> 'open' or starts_at > now()));

create policy "Tautan kelas untuk pengajar, admin, peserta lunas" on public.class_private for select to authenticated
  using (
    (select public.is_admin())
    or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = (select auth.uid()))
    or exists (select 1 from public.orders o where o.class_id = class_private.class_id and o.buyer_id = (select auth.uid()) and o.status = 'paid')
  );
create policy "Pengajar mengisi tautan kelas" on public.class_private for insert to authenticated
  with check ((select public.is_admin()) or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = (select auth.uid())));
create policy "Pengajar mengubah tautan kelas" on public.class_private for update to authenticated
  using ((select public.is_admin()) or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = (select auth.uid())))
  with check ((select public.is_admin()) or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = (select auth.uid())));

create policy "Pesanan untuk pembeli, pengajar, admin" on public.orders for select to authenticated
  using (
    buyer_id = (select auth.uid())
    or (select public.is_admin())
    or exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = (select auth.uid()))
  );
create policy "Pengguna memesan kelas yang dibuka" on public.orders for insert to authenticated
  with check (
    buyer_id = (select auth.uid()) and status = 'pending'
    and exists (select 1 from public.classes c where c.id = class_id and c.status = 'open' and c.starts_at > now())
  );
create policy "Admin melunasi pesanan" on public.orders for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Pembeli membatalkan pesanan yang belum dibayar" on public.orders for delete to authenticated
  using (buyer_id = (select auth.uid()) and status = 'pending');

create policy "Admin menyelesaikan pembayaran" on public.payment_events for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admin membaca pembayaran" on public.payment_events for select to authenticated
  using ((select public.is_admin()));
