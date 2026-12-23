-- Alamat halaman tiap training: /kelas/<slug>/. Dibuat sekali dari judulnya, dan tidak ikut berubah
-- saat judulnya diubah, supaya tautan yang sudah dibagikan tetap berlaku.
alter table public.trainings add column slug text;

create function public.set_training_slug() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_base text := trim(both '-' from left(trim(both '-' from regexp_replace(lower(new.title), '[^a-z0-9]+', '-', 'g')), 80));
  v_n int := 1;
begin
  if tg_op = 'UPDATE' and old.slug is not null then
    new.slug := old.slug;
    return new;
  end if;
  if v_base = '' then v_base := 'training'; end if;
  new.slug := v_base;
  while exists (select 1 from public.trainings t where t.slug = new.slug and t.id <> new.id) loop
    v_n := v_n + 1;
    new.slug := v_base || '-' || v_n;
  end loop;
  return new;
end $$;
revoke execute on function public.set_training_slug() from public, anon, authenticated;
create trigger trainings_slug before insert or update on public.trainings
  for each row execute function public.set_training_slug();

do $$
declare v_id uuid;
begin
  for v_id in select t.id from public.trainings t order by t.created_at loop
    update public.trainings set title = title where id = v_id; -- pemicunya mengisi slug
  end loop;
end $$;
alter table public.trainings alter column slug set not null;
create unique index trainings_slug_key on public.trainings (slug);

-- Sama seperti sebelumnya, ditambah training_id supaya testimoni bisa tampil di halaman trainingnya.
create or replace function public.get_testimonials() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.item), '[]'::jsonb) from (
    select jsonb_build_object('body', t.body, 'name', s.recipient_name, 'avatar_url', p.avatar_url, 'headline', p.headline,
      'training_title', s.training_title, 'training_id', c.training_id, 'teacher_id', c.teacher_id, 'teacher_name', s.teacher_name) item
    from public.testimonials t
    join public.certificates s on s.id = t.certificate_id
    join public.profiles p on p.id = s.user_id
    left join public.classes c on c.id = s.class_id
    where t.status = 'approved'
    order by t.updated_at desc limit 200) x
$$;
