-- Tiap sertifikat kini bisa punya dua testimoni: satu tentang kelasnya, satu tentang pengajarnya. Masing-masing disetujui sendiri.
-- Testimoni yang sudah ada ditulis untuk pertanyaan tentang kelas, jadi masuk ke 'class'.
alter table public.testimonials add column about text not null default 'class' check (about in ('class','teacher'));
alter table public.testimonials drop constraint testimonials_pkey, add primary key (certificate_id, about);

-- Isi kosong berarti dihapus. Isi yang diubah harus disetujui lagi.
-- p_about punya nilai bawaan supaya halaman versi lama tetap bisa mengirim testimoni.
drop function public.save_testimonial(uuid, text);
create function public.save_testimonial(p_certificate uuid, p_body text, p_about text default 'class') returns void
language plpgsql security definer set search_path = '' as $$
declare v_body text := trim(coalesce(p_body, ''));
begin
  if auth.uid() is null or not exists (select 1 from public.certificates s where s.id = p_certificate and s.user_id = auth.uid()) then
    raise exception 'Testimoni hanya bisa ditulis peserta yang hadir.';
  end if;
  if p_about is null or p_about not in ('class', 'teacher') then raise exception 'Jenis testimoni tidak dikenal.'; end if;
  if length(v_body) > 500 then raise exception 'Testimoni paling panjang 500 karakter.'; end if;
  if v_body = '' then
    delete from public.testimonials t where t.certificate_id = p_certificate and t.about = p_about;
  else
    insert into public.testimonials as t (certificate_id, about, body) values (p_certificate, p_about, v_body)
    on conflict (certificate_id, about) do update set body = excluded.body, status = 'pending', updated_at = now()
    where t.body <> excluded.body;
  end if;
end $$;
revoke execute on function public.save_testimonial(uuid, text, text) from public, anon, authenticated;
grant execute on function public.save_testimonial(uuid, text, text) to authenticated;

-- Sama seperti sebelumnya, ditambah about. Batasnya per jenis, supaya yang satu tidak menggeser yang lain.
create or replace function public.get_testimonials() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.item order by x.updated_at desc), '[]'::jsonb) from (
    select t.updated_at, row_number() over (partition by t.about order by t.updated_at desc) n,
      jsonb_build_object('about', t.about, 'body', t.body, 'name', s.recipient_name, 'avatar_url', p.avatar_url, 'headline', p.headline,
      'training_title', s.training_title, 'training_id', c.training_id, 'teacher_id', c.teacher_id, 'teacher_name', s.teacher_name) item
    from public.testimonials t
    join public.certificates s on s.id = t.certificate_id
    join public.profiles p on p.id = s.user_id
    left join public.classes c on c.id = s.class_id
    where t.status = 'approved') x
  where x.n <= 200
$$;
