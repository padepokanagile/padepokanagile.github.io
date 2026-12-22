-- Profil peserta tidak terbuka untuk umum. Yang bisa melihat sebuah profil: pemiliknya, admin,
-- semua orang kalau ia mengajar kelas yang dibuka, peserta kelasnya, dan pengajar yang kelasnya ia ikuti.
create function public.can_see_profile(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.classes c where c.teacher_id = p_id and (c.status = 'open' or public.has_order(c.id)))
    or exists (select 1 from public.orders o join public.classes c on c.id = o.class_id where o.buyer_id = p_id and c.teacher_id = auth.uid())
$$;
revoke execute on function public.can_see_profile(uuid) from public;
grant execute on function public.can_see_profile(uuid) to anon, authenticated;

drop policy "Profil bisa dibaca semua orang" on public.profiles;
create policy "Profil terbatas" on public.profiles for select using (public.can_see_profile(id));
