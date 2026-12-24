-- Harga diskon tiap training, dengan atau tanpa batas waktu. Harga normalnya tetap tersimpan dan tampil dicoret.
alter table public.trainings
  add column sale_price_idr int,
  add column sale_ends_at timestamptz,
  add constraint trainings_sale_price_check check (sale_price_idr > 0 and sale_price_idr < price_idr);

-- Harga yang berlaku sekarang. Sama dengan priceNow di src/training/price.ts.
create function public.price_now(p_price int, p_sale int, p_ends timestamptz) returns int
language sql stable set search_path = '' as $$
  select case when p_sale is not null and (p_ends is null or p_ends > now()) then p_sale else p_price end
$$;
revoke execute on function public.price_now(int, int, timestamptz) from public, anon, authenticated;

-- Dua fungsi ini sama dengan sebelumnya, hanya memakai harga yang berlaku sekarang.
create or replace function public.prepare_order() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_capacity int;
  v_paid int;
  v_teacher uuid;
  v_open boolean;
begin
  select public.price_now(t.price_idr, t.sale_price_idr, t.sale_ends_at), c.capacity, c.teacher_id, c.status = 'open' and t.is_published and c.starts_at > now()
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

-- Pesanan yang dibuat sebelum diskon juga boleh dibayar dengan harga diskon, karena itu yang ditagih Lynk.id.
create or replace function public.apply_lynk_payment(p_event_id uuid, p_order_id text, p_email text, p_title text, p_price int, p_ref text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_order uuid;
begin
  if p_order_id is not null then
    -- Id ada di tautan yang bisa diubah pembeli, jadi harga produknya harus cukup untuk pesanan itu.
    -- Kalau tidak cocok, jangan menebak lewat email: biarkan admin yang memeriksa.
    select o.id into v_order
    from public.orders o
    join public.classes c on c.id = o.class_id
    join public.trainings t on t.id = c.training_id
    where o.id::text = lower(trim(p_order_id))
      and o.status = 'pending'
      and c.status = 'open'
      and c.starts_at + make_interval(mins => t.duration_minutes) > now()
      and p_price >= least(o.amount_idr, public.price_now(t.price_idr, t.sale_price_idr, t.sale_ends_at))
    for update of o;
  else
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
  end if;
  if v_order is null then return null; end if;
  update public.orders set status = 'paid', paid_at = now(), lynk_ref_id = p_ref where id = v_order;
  update public.payment_events set matched_order_id = v_order where id = p_event_id;
  return v_order;
end $$;
