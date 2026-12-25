-- Pendaftaran tetap dibuka sampai 10 menit setelah kelas mulai. Sama dengan LATE_MINUTES di src/training/late.ts.
-- Fungsi ini sama dengan sebelumnya, hanya batas waktunya yang berubah.
create or replace function public.prepare_order() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_capacity int;
  v_paid int;
  v_teacher uuid;
  v_open boolean;
begin
  select public.price_now(t.price_idr, t.sale_price_idr, t.sale_ends_at), c.capacity, c.teacher_id, c.status = 'open' and t.is_published and c.starts_at > now() - interval '10 minutes'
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

alter policy "Pengguna memesan kelas yang dibuka" on public.orders
  with check (
    buyer_id = (select auth.uid()) and status = 'pending'
    and exists (select 1 from public.classes c where c.id = class_id and c.status = 'open' and c.starts_at > now() - interval '10 minutes')
  );
