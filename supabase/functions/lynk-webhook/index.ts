// Menerima webhook Lynk.id (event payment.received) dan melunasi pesanan yang cocok.
// Deploy tanpa verifikasi JWT: supabase functions deploy lynk-webhook --no-verify-jwt
// Secret yang dibutuhkan: LYNK_MERCHANT_KEY (dari dasbor Lynk.id setelah URL webhook disimpan).
import { createClient } from 'npm:@supabase/supabase-js@2';

// Akun Lynk.id hanya punya satu URL webhook dan akun ini dipakai bersama papan.web.app.
// Kiriman yang bukan dari tombol bayar halaman kelas diteruskan apa adanya ke webhook Papan,
// yang memeriksa tanda tangannya sendiri.
const PAPAN_WEBHOOK = 'https://xfsuunfzjxxfswjpulxc.supabase.co/functions/v1/lynk-webhook';

async function forwardToPapan(raw: string, headers: Headers) {
  const copy: Record<string, string> = { 'content-type': 'application/json' };
  for (const [name, value] of headers) if (name.startsWith('x-lynk-')) copy[name] = value;
  try {
    const response = await fetch(PAPAN_WEBHOOK, { method: 'POST', headers: copy, body: raw, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) console.error('Papan menjawab ' + response.status);
    return response.ok;
  } catch (error) {
    console.error(error);
    return false;
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// Tanda tangan v2 Lynk.id: HMAC-SHA256(merchant key, timestamp + "\n" + body mentah).
const sign = async (key: string, text: string) => {
  const encoder = new TextEncoder();
  const hmac = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', hmac, encoder.encode(text)))]
    .map(b => b.toString(16).padStart(2, '0')).join('');
};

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

  // Tanda tangan mencakup seluruh body, jadi periksa teks mentahnya sebelum dibaca sebagai JSON.
  const raw = await req.text();
  const timestamp = req.headers.get('x-lynk-timestamp') ?? '';
  const received = (req.headers.get('x-lynk-signature-v2') ?? '').toLowerCase();
  const fresh = /^\d+$/.test(timestamp) && Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300;
  if (!fresh || !sameText(await sign(merchantKey, timestamp + '\n' + raw), received)) return json({ error: 'invalid signature' }, 401);

  let body: any;
  try { body = JSON.parse(raw); } catch { return json({ error: 'invalid json' }, 400); }
  const data = body?.data ?? {};
  // Contoh dari tombol Test URL di dasbor Lynk.id, bukan pembayaran.
  if (data.message_title === 'TEST Webhook POST') return json({ test: true });

  const message = data.message_data ?? {};
  const items: any[] = message.items ?? [];
  const isOurs = (item: any) => item?.utm_params?.utm_source === 'padepokanagile';
  const tagged = items.some(isOurs);
  // Kalau penerusan gagal, jawab 502 supaya tercatat gagal di Lynk.id dan bisa dikirim ulang dari sana.
  const status = tagged || await forwardToPapan(raw, req.headers) ? 200 : 502;
  if (body.event !== 'payment.received' || data.message_action !== 'SUCCESS') return json({ ignored: true }, status);

  const refId = String(message.refId ?? '');
  const messageId = String(data.message_id ?? '');
  const grandTotal = message.totals?.grandTotal;
  if (!refId || !messageId) return json({ error: 'refId atau message_id kosong' }, 400);

  const email = String(message.customer?.email ?? '').trim();
  const titles = items.map(item => String(item?.title ?? '')).filter(Boolean);
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  // Tanpa id pesanan, hanya simpan pembayaran untuk produk yang memang dipakai training di sini.
  if (!tagged) {
    const { data: trainings, error: readError } = await supabase.from('trainings').select('lynk_title').not('lynk_title', 'is', null);
    if (readError) { console.error(readError); return json({ error: 'gagal membaca training' }, 500); }
    const known = new Set(trainings.map((t: any) => t.lynk_title.trim().toLowerCase()));
    if (!titles.some(title => known.has(title.trim().toLowerCase()))) return json({ ignored: true }, status);
  }

  const { data: event, error } = await supabase.from('payment_events').insert({
    message_id: messageId, ref_id: refId, email, item_titles: titles,
    grand_total: Number.isFinite(Number(grandTotal)) ? Math.round(Number(grandTotal)) : null, payload: body,
  }).select('id').single();
  if (error) {
    // Pembayaran yang sama bisa dikirim ulang (message_id atau ref_id sudah ada).
    if (error.code === '23505') return json({ duplicate: true }, status);
    console.error(error);
    return json({ error: 'gagal menyimpan' }, 500);
  }

  const matched: string[] = [];
  for (const item of items) {
    // Id pesanan yang dititipkan halaman kelas di tautan checkout. Tag utm dari tempat lain diabaikan.
    const utm = item?.utm_params ?? {};
    const { data: orderId, error: applyError } = await supabase.rpc('apply_lynk_payment', {
      p_event_id: event.id,
      p_order_id: isOurs(item) ? String(utm.utm_content ?? '') : null,
      p_email: email,
      p_title: String(item?.title ?? ''),
      p_price: Math.round(Number(item?.price) || 0),
      p_ref: refId,
    });
    if (applyError) console.error(applyError);
    else if (orderId) matched.push(orderId);
  }
  // Pembayaran yang tidak cocok tetap tersimpan dan muncul di halaman admin untuk dilunasi manual.
  return json({ matched }, status);
});
