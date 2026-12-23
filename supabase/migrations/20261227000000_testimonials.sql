-- Testimoni dari peserta yang hadir, satu per sertifikat. Tampil di situs setelah disetujui admin.
create table public.testimonials (
  certificate_id uuid primary key references public.certificates(id) on delete cascade,
  body text not null check (length(body) between 1 and 500),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  updated_at timestamptz not null default now()
);
alter table public.testimonials enable row level security;
revoke all on public.testimonials from anon, authenticated;
grant all on public.testimonials to service_role;
grant select, update (status) on public.testimonials to authenticated;
-- Aturan baca sertifikat ikut berlaku di sini: pemilik, pengajar kelasnya, dan admin.
create policy "Testimoni mengikuti sertifikatnya" on public.testimonials for select to authenticated
  using (exists (select 1 from public.certificates s where s.id = certificate_id));
create policy "Admin menilai testimoni" on public.testimonials for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Isi kosong berarti dihapus. Isi yang diubah harus disetujui lagi.
create function public.save_testimonial(p_certificate uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_body text := trim(coalesce(p_body, ''));
begin
  if auth.uid() is null or not exists (select 1 from public.certificates s where s.id = p_certificate and s.user_id = auth.uid()) then
    raise exception 'Testimoni hanya bisa ditulis peserta yang hadir.';
  end if;
  if length(v_body) > 500 then raise exception 'Testimoni paling panjang 500 karakter.'; end if;
  if v_body = '' then
    delete from public.testimonials where certificate_id = p_certificate;
  else
    insert into public.testimonials as t (certificate_id, body) values (p_certificate, v_body)
    on conflict (certificate_id) do update set body = excluded.body, status = 'pending', updated_at = now()
    where t.body <> excluded.body;
  end if;
end $$;

-- Hanya testimoni yang sudah disetujui, terbaru di atas.
create function public.get_testimonials() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.item), '[]'::jsonb) from (
    select jsonb_build_object('body', t.body, 'name', s.recipient_name, 'avatar_url', p.avatar_url, 'headline', p.headline,
      'training_title', s.training_title, 'teacher_id', c.teacher_id, 'teacher_name', s.teacher_name) item
    from public.testimonials t
    join public.certificates s on s.id = t.certificate_id
    join public.profiles p on p.id = s.user_id
    left join public.classes c on c.id = s.class_id
    where t.status = 'approved'
    order by t.updated_at desc limit 200) x
$$;
revoke execute on function public.save_testimonial(uuid, text), public.get_testimonials() from public, anon, authenticated;
grant execute on function public.save_testimonial(uuid, text) to authenticated;
grant execute on function public.get_testimonials() to anon, authenticated;
