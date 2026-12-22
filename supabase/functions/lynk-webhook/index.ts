// Menerima webhook Lynk.id (event payment.received) dan melunasi pesanan yang cocok.
// Deploy tanpa verifikasi JWT: supabase functions deploy lynk-webhook --no-verify-jwt
// Secret yang dibutuhkan: LYNK_MERCHANT_KEY (dari dasbor Lynk.id setelah URL webhook disimpan).
import { createClient } from 'npm:@supabase/supabase-js@2';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map(b => b.toString(16).padStart(2, '0')).join('');

const sameText = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const merchantKey = Deno.env.get('LYNK_MERCHANT_KEY');
  if (!merchantKey) return json({ error: 'LYNK_MERCHANT_KEY belum diatur' }, 500);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'invalid json' }, 400); }
  const data = body?.data ?? {};
  const message = data.message_data ?? {};
  const refId = String(message.refId ?? '');
  const messageId = String(data.message_id ?? '');
  const grandTotal = message.totals?.grandTotal;

  // Tanda tangan Lynk.id: sha256(grandTotal + refId + message_id + merchant key).
  const expected = await sha256(String(grandTotal ?? '') + refId + messageId + merchantKey);
  const received = (req.headers.get('x-lynk-signature') ?? '').toLowerCase();
  if (!messageId || !sameText(expected, received)) return json({ error: 'invalid signature' }, 401);

  if (body.event !== 'payment.received' || data.message_action !== 'SUCCESS') return json({ ignored: true });

  const email = String(message.customer?.email ?? '').trim();
  const titles: string[] = (message.items ?? []).map((item: any) => String(item?.title ?? '')).filter(Boolean);
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const { data: event, error } = await supabase.from('payment_events').insert({
    message_id: messageId, ref_id: refId, email, item_titles: titles,
    grand_total: Number.isFinite(Number(grandTotal)) ? Math.round(Number(grandTotal)) : null, payload: body,
  }).select('id').single();
  if (error) {
    // Lynk.id bisa mengirim ulang webhook yang sama.
    if (error.code === '23505') return json({ duplicate: true });
    console.error(error);
    return json({ error: 'gagal menyimpan' }, 500);
  }

  const matched: string[] = [];
  for (const title of titles) {
    const { data: orderId, error: applyError } = await supabase.rpc('apply_lynk_payment', {
      p_event_id: event.id, p_email: email, p_title: title, p_ref: refId,
    });
    if (applyError) console.error(applyError);
    else if (orderId) matched.push(orderId);
  }
  // Pembayaran yang tidak cocok tetap tersimpan dan muncul di halaman admin untuk dilunasi manual.
  return json({ matched });
});
