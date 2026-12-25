-- Nomor WhatsApp tiap pengguna, hanya untuk menghubungi soal kelas. Wajib diisi setelah masuk (diminta di halaman kelas).
-- Dipisah dari profiles, karena profil pengajar dan pemilik sertifikat bisa dibaca umum.
create table public.contacts (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  whatsapp text not null check (whatsapp ~ '^[1-9][0-9]{7,14}$'),
  updated_at timestamptz not null default now()
);
alter table public.contacts enable row level security;
revoke all on public.contacts from anon, authenticated;
grant all on public.contacts to service_role;
grant select, insert, update on public.contacts to authenticated;

-- Pengajar hanya melihat nomor peserta yang sudah lunas di kelasnya.
create function public.can_see_contact(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.orders o join public.classes c on c.id = o.class_id
      where o.buyer_id = p_user and o.status = 'paid' and c.teacher_id = auth.uid())
$$;
revoke execute on function public.can_see_contact(uuid) from public, anon;
grant execute on function public.can_see_contact(uuid) to authenticated;

create policy "Nomor untuk pemiliknya, admin, dan pengajarnya" on public.contacts for select to authenticated
  using (public.can_see_contact(user_id));
create policy "Pengguna mengisi nomornya" on public.contacts for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "Pengguna mengubah nomornya" on public.contacts for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
