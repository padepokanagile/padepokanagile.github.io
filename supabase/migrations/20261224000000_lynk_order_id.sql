-- Pembayaran Lynk.id dicocokkan lewat id pesanan yang kami titipkan di tautan checkout
-- (utm_source=padepokanagile&utm_content=<id pesanan>). Judul produk dan email hanya cadangan
-- untuk pembayaran yang datang tanpa id itu.
drop function public.apply_lynk_payment(uuid, text, text, text);

create function public.apply_lynk_payment(p_event_id uuid, p_order_id text, p_email text, p_title text, p_price int, p_ref text) returns uuid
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
      and p_price >= o.amount_idr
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
revoke execute on function public.apply_lynk_payment(uuid, text, text, text, int, text) from public, anon, authenticated;
grant execute on function public.apply_lynk_payment(uuid, text, text, text, int, text) to service_role;

-- Kiriman ulang dari dasbor Lynk.id bisa memakai message_id baru untuk pembayaran yang sama.
create unique index payment_events_ref_idx on public.payment_events (ref_id);
