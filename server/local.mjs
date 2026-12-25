// Backend lokal untuk pengembangan: Node + SQLite, tanpa dependensi.
// Jalankan: npm run api   (data tersimpan di server/data.db)
// Aturan aksesnya sama dengan supabase/migrations, supaya nanti mudah dipindah ke Supabase.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT || 8787);
const MERCHANT_KEY = process.env.LYNK_MERCHANT_KEY || 'kunci-lokal';
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
const ORIGINS = (process.env.WEB_ORIGINS || 'http://localhost:4321,http://127.0.0.1:4321').split(',');

const db = new DatabaseSync(process.env.DB_FILE || fileURLToPath(new URL('./data.db', import.meta.url)));
db.exec([
  'pragma foreign_keys = on',
  'create table if not exists users (id text primary key, email text not null unique, full_name text not null, is_admin integer not null default 0, created_at text not null)',
  'create table if not exists sessions (token text primary key, user_id text not null references users(id) on delete cascade)',
  'create table if not exists trainings (id text primary key, title text not null, description text not null default \'\', duration_minutes integer not null default 60, price_idr integer not null, lynk_url text, lynk_title text, is_published integer not null default 0, created_at text not null)',
  'create table if not exists classes (id text primary key, training_id text not null references trainings(id) on delete cascade, teacher_id text not null references users(id), starts_at text not null, capacity integer not null default 20, meeting_url text not null, status text not null default \'pending\', created_at text not null)',
  'create table if not exists orders (id text primary key, class_id text not null references classes(id) on delete cascade, buyer_id text not null references users(id), buyer_email text not null, amount_idr integer not null, status text not null default \'pending\', lynk_ref_id text, paid_at text, created_at text not null, unique (class_id, buyer_id))',
  'create table if not exists certificates (id text primary key, serial_no integer not null, class_id text references classes(id) on delete set null, user_id text not null references users(id) on delete cascade, recipient_name text not null, training_title text not null, duration_minutes integer not null, held_at text not null, teacher_name text not null, comment text, is_hidden integer not null default 0, issued_at text not null, unique (class_id, user_id))',
  'create table if not exists testimonials (certificate_id text not null references certificates(id) on delete cascade, about text not null default \'class\', body text not null, status text not null default \'pending\', updated_at text not null, primary key (certificate_id, about))',
  'create table if not exists signatures (user_id text primary key references users(id) on delete cascade, image text, draft text, rejected integer not null default 0, submitted_at text not null)',
  'create table if not exists payment_events (id text primary key, message_id text not null unique, ref_id text, email text, item_titles text not null, grand_total integer, payload text not null, matched_order_id text, created_at text not null)',
].join(';'));

// Foto profil: nanti diisi dari akun Google; di lokal diisi oleh server/seed.mjs.
// Profil pengajar (headline, bio, LinkedIn) ditulis sendiri oleh pengajarnya dan terlihat oleh calon peserta.
for (const column of ['avatar_url', 'headline', 'bio', 'linkedin_url', 'whatsapp']) {
  try { db.exec('alter table users add column ' + column + ' text'); } catch { /* kolom sudah ada */ }
}
try { db.exec('alter table trainings add column banner_url text'); } catch { /* kolom sudah ada */ }
try { db.exec('alter table trainings add column sale_price_idr integer'); } catch { /* kolom sudah ada */ }
try { db.exec('alter table trainings add column sale_ends_at text'); } catch { /* kolom sudah ada */ }
try { db.exec('alter table trainings add column slug text'); } catch { /* kolom sudah ada */ }
try { db.exec('alter table trainings add column owner_id text'); } catch { /* kolom sudah ada */ }
try { db.exec('alter table certificates add column owner_name text'); } catch { /* kolom sudah ada */ }
for (const column of ['teacher_id', 'owner_id']) {
  try { db.exec('alter table certificates add column ' + column + ' text'); } catch { /* kolom sudah ada */ }
}
try { db.exec('alter table payment_events add column resolved_at text'); } catch { /* kolom sudah ada */ }
// Testimoni lama (satu per sertifikat) dipindah ke tabel yang membedakan kelas dan pengajar. SQLite tidak bisa mengganti primary key.
if (!db.prepare('select 1 ok from pragma_table_info(\'testimonials\') where name = \'about\'').get()) db.exec([
  'begin',
  'create table testimonials_new (certificate_id text not null references certificates(id) on delete cascade, about text not null default \'class\', body text not null, status text not null default \'pending\', updated_at text not null, primary key (certificate_id, about))',
  'insert into testimonials_new (certificate_id, body, status, updated_at) select certificate_id, body, status, updated_at from testimonials',
  'drop table testimonials',
  'alter table testimonials_new rename to testimonials',
  'commit',
].join(';'));

const all = (sql, ...args) => db.prepare(sql).all(...args);
const get = (sql, ...args) => db.prepare(sql).get(...args);
const run = (sql, ...args) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
const LATE_MINUTES = 10; // sama dengan src/training/late.ts
const registrationCutoff = () => new Date(Date.now() - LATE_MINUTES * 60000).toISOString();

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new HttpError(status, message); };
const text = (value, label, max = 2000) => {
  const s = String(value ?? '').trim();
  if (s.length > max) fail(400, label + ' terlalu panjang.');
  return s;
};
const positive = (value, label) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) fail(400, label + ' harus berupa angka lebih dari 0.');
  return n;
};
const httpsUrl = (value, label, required) => {
  const s = text(value, label, 500);
  if (!s && !required) return null;
  if (!/^https:\/\/\S+$/i.test(s)) fail(400, label + ' harus diawali https://');
  return s;
};

// Banner training: gambar yang diunggah (di lokal disimpan sebagai data URL), tautan https, atau gambar bawaan situs di /banners/.
const bannerUrl = value => {
  if (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value ?? '')) return value;
  const s = text(value, 'Gambar banner', 500);
  if (!s) return null;
  if (!/^(https:\/\/\S+|\/banners\/[\w.-]+)$/i.test(s)) fail(400, 'Gambar banner harus berupa tautan https://');
  return s;
};

// Sama dengan price_now di migrasi Supabase.
const priceNow = t => t.sale_price_idr != null && (!t.sale_ends_at || new Date(t.sale_ends_at) > new Date()) ? t.sale_price_idr : t.price_idr;

function trainingInput(body) {
  const title = text(body.title, 'Judul', 200);
  if (!title) fail(400, 'Judul wajib diisi.');
  const sale = body.sale_price_idr == null ? null : positive(body.sale_price_idr, 'Harga diskon');
  if (sale !== null && sale >= positive(body.price_idr, 'Harga')) fail(400, 'Harga diskon harus lebih rendah dari harga normal.');
  return {
    title,
    description: text(body.description, 'Deskripsi', 20_000_000),
    duration_minutes: positive(body.duration_minutes ?? 60, 'Durasi'),
    price_idr: positive(body.price_idr, 'Harga'),
    sale_price_idr: sale,
    sale_ends_at: body.sale_ends_at ? new Date(body.sale_ends_at).toISOString() : null,
    lynk_url: httpsUrl(body.lynk_url, 'Tautan Lynk.id', false),
    lynk_title: text(body.lynk_title, 'Judul produk Lynk.id', 200) || null,
    banner_url: bannerUrl(body.banner_url),
    is_published: body.is_published ? 1 : 0,
    owner_id: get('select id from users where id = ?', String(body.owner_id ?? ''))?.id ?? fail(400, 'Pilih Product Owner training ini.'),
  };
}

// Pembayaran dicocokkan lewat judul produk, jadi dua training tidak boleh memakai judul yang sama.
function uniqueLynkTitle(title, exceptId = '') {
  if (title && get('select 1 ok from trainings where lower(trim(lynk_title)) = lower(trim(?)) and id <> ?', title, exceptId)) fail(409, 'Judul produk Lynk.id itu sudah dipakai training lain.');
}

const paidCount = classId => get('select count(*) n from orders where class_id = ? and status = \'paid\'', classId).n;

// Sama dengan set_training_slug di migrasi Supabase, tapi diisi saat dibaca karena seed.mjs menulis langsung ke database.
function fillSlugs() {
  run('update trainings set owner_id = (select id from users order by is_admin desc, created_at limit 1) where owner_id is null or owner_id not in (select id from users)');
  for (const t of all('select id, title from trainings where slug is null order by created_at')) {
    const base = t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '') || 'training';
    let slug = base;
    for (let n = 2; get('select 1 ok from trainings where slug = ?', slug); n++) slug = base + '-' + n;
    run('update trainings set slug = ? where id = ?', slug, t.id);
  }
}
function publicTrainings() {
  fillSlugs();
  return all('select id, slug, title, description, duration_minutes, price_idr, sale_price_idr, sale_ends_at, banner_url, owner_id from trainings where is_published = 1')
    .map(t => ({ ...t, owner: get('select full_name, avatar_url, headline from users where id = ?', t.owner_id) }));
}
function trainingPage(slug) {
  const t = publicTrainings().find(t => t.slug === slug);
  if (!t) return null;
  const classes = all('select c.id, c.starts_at, c.capacity, c.teacher_id, u.full_name, u.avatar_url, u.headline from classes c join users u on u.id = c.teacher_id where c.training_id = ? and c.status = \'open\' and c.starts_at > ? order by c.starts_at', t.id, registrationCutoff());
  return { ...t, classes: classes.map(({ full_name, avatar_url, headline, ...c }) => ({ ...c, paid: paidCount(c.id), teacher: { full_name, avatar_url, headline } })) };
}

function state(user) {
  fillSlugs();
  const admin = !!user?.is_admin;
  const uid = user?.id ?? '';
  const trainings = all(// Peserta dan pengajar tetap melihat training kelasnya walaupun sudah disembunyikan.
    'select * from trainings t where is_published = 1 or ? or owner_id = ? or exists (select 1 from classes c left join orders o on o.class_id = c.id where c.training_id = t.id and (c.teacher_id = ? or o.buyer_id = ?)) order by title', admin ? 1 : 0, uid, uid, uid);
  const classes = all(
    'select c.*, u.full_name teacher_name, u.avatar_url teacher_avatar, u.headline teacher_headline, u.bio teacher_bio, u.linkedin_url teacher_linkedin from classes c join users u on u.id = c.teacher_id where c.status = \'open\' or c.teacher_id = ? or ? or exists (select 1 from orders o where o.class_id = c.id and o.buyer_id = ?) order by c.starts_at',
    uid, admin ? 1 : 0, uid,
  ).map(c => {
    const paidByMe = uid && get('select 1 ok from orders where class_id = ? and buyer_id = ? and status = \'paid\'', c.id, uid);
    // Tautan ruang online hanya untuk pengajar, admin, dan peserta yang sudah lunas.
    const canJoin = admin || c.teacher_id === uid || paidByMe;
    return { ...c, meeting_url: canJoin ? c.meeting_url : null, paid: paidCount(c.id) };
  });
  const orders = user ? all(
    'select o.*, u.full_name buyer_name, u.avatar_url buyer_avatar, case when ? or o.buyer_id = ? or (o.status = \'paid\' and c.teacher_id = ?) then u.whatsapp end buyer_whatsapp from orders o join users u on u.id = o.buyer_id join classes c on c.id = o.class_id where o.buyer_id = ? or c.teacher_id = ? or ? order by o.created_at desc',
    admin ? 1 : 0, uid, uid, uid, uid, admin ? 1 : 0,
  ) : [];
  const events = admin
    ? all('select id, email, item_titles, grand_total, ref_id, created_at from payment_events where matched_order_id is null and resolved_at is null order by created_at desc')
        .map(e => ({ ...e, item_titles: JSON.parse(e.item_titles) }))
    : [];
  const certificates = user ? all('select s.* from certificates s left join classes c on c.id = s.class_id where s.user_id = ? or c.teacher_id = ? or ? order by s.held_at desc', uid, uid, admin ? 1 : 0) : [];
  const reviews = all('select certificate_id, about, body, status from testimonials order by updated_at').filter(r => certificates.some(s => s.id === r.certificate_id));
  return { user: user ?? null, trainings, classes, orders, certificates, testimonials: publicTestimonials(), reviews, signatures: user ? all('select * from signatures where user_id = ? or ? order by submitted_at', uid, admin ? 1 : 0) : [], events, people: admin ? all('select id, full_name from users order by full_name') : [], local: true };
}

const publicTestimonials = () => ['class', 'teacher'].flatMap(about => all('select t.about, t.updated_at, t.body, s.recipient_name name, u.avatar_url, u.headline, s.training_title, c.training_id, c.teacher_id, s.teacher_name from testimonials t join certificates s on s.id = t.certificate_id join users u on u.id = s.user_id left join classes c on c.id = s.class_id where t.status = \'approved\' and t.about = ? order by t.updated_at desc limit 200', about))
  .sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map(({ updated_at, ...t }) => t);
// Sama dengan save_testimonial: isi kosong berarti dihapus, isi yang diubah harus disetujui lagi.
function saveTestimonial(certificateId, about, value, user) {
  if (!get('select 1 ok from certificates where id = ? and user_id = ?', certificateId, user.id)) fail(403, 'Testimoni hanya bisa ditulis peserta yang hadir.');
  if (!['class', 'teacher'].includes(about)) fail(400, 'Jenis testimoni tidak dikenal.');
  const body = text(value, 'Testimoni', 500);
  if (!body) run('delete from testimonials where certificate_id = ? and about = ?', certificateId, about);
  else run('insert into testimonials (certificate_id, about, body, updated_at) values (?,?,?,?) on conflict (certificate_id, about) do update set body = excluded.body, status = \'pending\', updated_at = excluded.updated_at where testimonials.body <> excluded.body', certificateId, about, body, now());
  return { ok: true };
}
// Tiga fungsi ini sama dengan save_attendance, get_certificate, dan get_profile di migrasi Supabase.
function saveAttendance(classId, rows, user) {
  const c = get('select c.*, t.title, t.duration_minutes, u.full_name teacher_name, case when t.owner_id <> c.teacher_id then w.full_name end owner_name, case when t.owner_id <> c.teacher_id then t.owner_id end owner_id from classes c join trainings t on t.id = c.training_id join users u on u.id = c.teacher_id left join users w on w.id = t.owner_id where c.id = ?', classId);
  if (!c || !(c.teacher_id === user.id || user.is_admin)) fail(403, 'Hanya pengajar kelas ini yang boleh mencatat kehadiran.');
  if (c.status !== 'open' || new Date(c.starts_at) > new Date()) fail(400, 'Kehadiran bisa dicatat setelah kelas dimulai.');
  if (!Array.isArray(rows)) fail(400, 'Daftar kehadiran tidak valid.');
  const list = rows.map(r => ({ id: String(r.user_id), attended: r.attended === true, comment: text(r.comment, 'Komentar', 300) || null }));
  for (const r of list) {
    if (!r.attended) { run('delete from certificates where class_id = ? and user_id = ?', c.id, r.id); continue; }
    const buyer = get('select u.full_name from orders o join users u on u.id = o.buyer_id where o.class_id = ? and o.buyer_id = ? and o.status = \'paid\'', c.id, r.id);
    if (buyer) run('insert into certificates (id, serial_no, class_id, user_id, recipient_name, training_title, duration_minutes, held_at, teacher_name, owner_name, teacher_id, owner_id, comment, issued_at) values (?,(select coalesce(max(serial_no), 0) + 1 from certificates),?,?,?,?,?,?,?,?,?,?,?,?) on conflict (class_id, user_id) do update set comment = excluded.comment',
      randomUUID(), c.id, r.id, buyer.full_name.trim() || 'Peserta', c.title, c.duration_minutes, c.starts_at, c.teacher_name, c.owner_name, c.teacher_id, c.owner_id, r.comment, now());
  }
  return { ok: true };
}
function publicCertificate(id) {
  const s = get('select * from certificates where id = ?', id);
  if (!s) return null;
  const { class_id, user_id, is_hidden, teacher_id, owner_id, ...rest } = s;
  const signature = who => get('select image from signatures where user_id = ?', who)?.image ?? null;
  return { ...rest, teacher_signature: signature(teacher_id), owner_signature: signature(owner_id), profile_id: is_hidden ? null : user_id };
}
function publicProfile(id) {
  const p = get('select full_name, avatar_url, headline, bio, linkedin_url from users where id = ?', id);
  const certificates = all('select id, training_title, held_at, teacher_name from certificates where user_id = ? and is_hidden = 0 order by held_at desc', id);
  if (!p || (!certificates.length && !get('select 1 ok from classes where teacher_id = ? and status = \'open\'', id) && !get('select 1 ok from trainings where owner_id = ? and is_published = 1', id))) return null;
  return { ...p, certificates };
}

// Sama dengan apply_lynk_payment di migrasi Supabase.
function applyLynkPayment(eventId, orderId, email, title, price, refId) {
  const base = 'select o.id, o.amount_idr, t.price_idr, t.sale_price_idr, t.sale_ends_at from orders o join classes c on c.id = o.class_id join trainings t on t.id = c.training_id where o.status = \'pending\' and c.status = \'open\' and julianday(c.starts_at) + t.duration_minutes / 1440.0 > julianday(\'now\')';
  // Dengan id pesanan: harga produk harus cukup, dan jangan menebak lewat email kalau tidak cocok.
  // Pesanan yang dibuat sebelum diskon juga boleh dibayar dengan harga diskon.
  const enough = o => o && price >= Math.min(o.amount_idr, priceNow(o)) ? o : undefined;
  const order = orderId !== null
    ? enough(get(base + ' and o.id = lower(trim(?))', orderId))
    : get(base + ' and lower(o.buyer_email) = lower(trim(?)) and lower(trim(t.lynk_title)) = lower(trim(?)) order by o.created_at desc limit 1', email, title);
  if (!order) return null;
  run('update orders set status = \'paid\', paid_at = ?, lynk_ref_id = ? where id = ?', now(), refId, order.id);
  run('update payment_events set matched_order_id = ? where id = ?', order.id, eventId);
  return order.id;
}

const lynkSignature = (timestamp, raw) => createHmac('sha256', MERCHANT_KEY).update(timestamp + '\n' + raw).digest('hex');

// Sama dengan supabase/functions/lynk-webhook.
function lynkWebhook(raw, timestamp = '', signature = '') {
  const expected = Buffer.from(lynkSignature(timestamp, raw));
  const received = Buffer.from(signature.toLowerCase());
  const fresh = /^\d+$/.test(timestamp) && Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300;
  if (!fresh || expected.length !== received.length || !timingSafeEqual(expected, received)) fail(401, 'invalid signature');
  const body = JSON.parse(raw);
  const data = body?.data ?? {};
  if (data.message_title === 'TEST Webhook POST') return { test: true };
  if (body.event !== 'payment.received' || data.message_action !== 'SUCCESS') return { ignored: true };
  const message = data.message_data ?? {};
  const refId = String(message.refId ?? '');
  const messageId = String(data.message_id ?? '');
  const grandTotal = message.totals?.grandTotal;
  if (!refId || !messageId) fail(400, 'refId atau message_id kosong');
  if (get('select 1 ok from payment_events where message_id = ? or ref_id = ?', messageId, refId)) return { duplicate: true };
  const email = String(message.customer?.email ?? '').trim();
  const items = message.items ?? [];
  const titles = items.map(item => String(item?.title ?? '')).filter(Boolean);
  // Akun Lynk.id dipakai bersama aplikasi lain: abaikan pembayaran yang bukan untuk training di sini.
  // (Di produksi, kiriman seperti ini diteruskan ke Papan.)
  const known = title => get('select 1 ok from trainings where lower(trim(lynk_title)) = lower(trim(?))', title);
  if (!items.some(item => item?.utm_params?.utm_source === 'padepokanagile') && !titles.some(known)) return { ignored: true };
  const eventId = randomUUID();
  run('insert into payment_events (id, message_id, ref_id, email, item_titles, grand_total, payload, created_at) values (?,?,?,?,?,?,?,?)',
    eventId, messageId, refId, email, JSON.stringify(titles), Number.isFinite(Number(grandTotal)) ? Math.round(Number(grandTotal)) : null, JSON.stringify(body), now());
  return { matched: items.map(item => {
    const utm = item?.utm_params ?? {};
    const orderId = utm.utm_source === 'padepokanagile' ? String(utm.utm_content ?? '') : null;
    return applyLynkPayment(eventId, orderId, email, String(item?.title ?? ''), Math.round(Number(item?.price) || 0), refId);
  }).filter(Boolean) };
}

function route(method, path, body, user, headers) {
  const needUser = () => user ?? fail(401, 'Silakan masuk dulu.');
  const needAdmin = () => needUser().is_admin ? user : fail(403, 'Hanya admin yang boleh melakukan ini.');
  const [, resource, id, action] = path.split('/');

  if (method === 'GET' && path === '/state') return state(user);

  // Pengganti sementara Google login: siapa pun bisa masuk dengan email apa saja. Hanya untuk lokal.
  if (method === 'POST' && path === '/auth/dev-login') {
    const email = text(body.email, 'Email', 200).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Email tidak valid.');
    let found = get('select * from users where email = ?', email);
    if (!found) {
      // Tanpa ADMIN_EMAILS, pengguna pertama menjadi admin (selama belum ada admin, misalnya setelah npm run seed).
      const first = get('select count(*) n from users where is_admin = 1').n === 0;
      const isAdmin = ADMIN_EMAILS.length ? ADMIN_EMAILS.includes(email) : first;
      found = { id: randomUUID(), email, full_name: text(body.name, 'Nama', 100) || email.split('@')[0], is_admin: isAdmin ? 1 : 0 };
      run('insert into users (id, email, full_name, is_admin, created_at) values (?,?,?,?,?)', found.id, found.email, found.full_name, found.is_admin, now());
    }
    const token = randomUUID();
    run('insert into sessions (token, user_id) values (?,?)', token, found.id);
    return { token };
  }
  if (method === 'POST' && path === '/auth/logout') {
    run('delete from sessions where token = ?', headers.token ?? '');
    return { ok: true };
  }

  if (method === 'PATCH' && path === '/me') {
    needUser();
    const name = text(body.full_name, 'Nama', 100);
    if (!name) fail(400, 'Nama wajib diisi.');
    run('update users set full_name = ?, headline = ?, bio = ?, linkedin_url = ? where id = ?',
      name, text(body.headline, 'Peran', 120) || null, text(body.bio, 'Bio', 1200) || null, httpsUrl(body.linkedin_url, 'Tautan LinkedIn', false), user.id);
    return { ok: true };
  }

  if (method === 'PATCH' && path === '/me/whatsapp') {
    needUser();
    if (!/^[1-9][0-9]{7,14}$/.test(String(body.whatsapp ?? ''))) fail(400, 'Nomor WhatsApp tidak valid.');
    run('update users set whatsapp = ? where id = ?', body.whatsapp, user.id);
    return { ok: true };
  }

  if (resource === 'trainings' && method === 'GET' && !id) return publicTrainings();
  if (resource === 'trainings' && method === 'GET' && id) return trainingPage(id);
  if (resource === 'trainings' && method === 'POST' && !id) {
    needAdmin();
    const t = trainingInput({ owner_id: user.id, ...body });
    uniqueLynkTitle(t.lynk_title);
    run('insert into trainings (id, title, description, duration_minutes, price_idr, sale_price_idr, sale_ends_at, lynk_url, lynk_title, banner_url, is_published, owner_id, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      randomUUID(), t.title, t.description, t.duration_minutes, t.price_idr, t.sale_price_idr, t.sale_ends_at, t.lynk_url, t.lynk_title, t.banner_url, t.is_published, t.owner_id, now());
    return { ok: true };
  }
  if (resource === 'trainings' && method === 'PATCH' && id) {
    needUser();
    const old = get('select * from trainings where id = ?', id) ?? fail(404, 'Training tidak ditemukan.');
    if (!user.is_admin) {
      if (old.owner_id !== user.id) fail(403, 'Hanya admin dan Product Owner training ini yang boleh mengubahnya.');
      if (Object.keys(body).some(key => !['title', 'description', 'duration_minutes', 'banner_url'].includes(key))) fail(403, 'Product Owner hanya bisa mengubah judul, deskripsi, durasi, dan banner.');
    }
    const t = trainingInput({ ...old, ...body });
    uniqueLynkTitle(t.lynk_title, id);
    run('update trainings set title = ?, description = ?, duration_minutes = ?, price_idr = ?, sale_price_idr = ?, sale_ends_at = ?, lynk_url = ?, lynk_title = ?, banner_url = ?, is_published = ?, owner_id = ? where id = ?',
      t.title, t.description, t.duration_minutes, t.price_idr, t.sale_price_idr, t.sale_ends_at, t.lynk_url, t.lynk_title, t.banner_url, t.is_published, t.owner_id, id);
    return { ok: true };
  }

  if (resource === 'classes' && method === 'POST' && !id) {
    needUser();
    const training = get('select * from trainings where id = ? and is_published = 1', String(body.training_id ?? '')) ?? fail(400, 'Pilih training yang tersedia.');
    const startsAt = new Date(String(body.starts_at ?? ''));
    if (Number.isNaN(startsAt.getTime()) || startsAt <= new Date()) fail(400, 'Waktu mulai harus di masa depan.');
    if (!get('select 1 ok from signatures where user_id = ? and (image is not null or draft is not null)', user.id)) fail(400, 'Kirim tanda tanganmu dulu sebelum mengajukan kelas.');
    // Kelas baru selalu menunggu persetujuan admin.
    run('insert into classes (id, training_id, teacher_id, starts_at, capacity, meeting_url, status, created_at) values (?,?,?,?,?,?,?,?)',
      randomUUID(), training.id, user.id, startsAt.toISOString(), positive(body.capacity ?? 20, 'Kuota'), httpsUrl(body.meeting_url, 'Tautan ruang online', true), 'pending', now());
    return { ok: true };
  }
  if (resource === 'classes' && method === 'POST' && action === 'attendance') return saveAttendance(id, body.rows, needUser());
  if (resource === 'certificates' && method === 'GET' && id) return publicCertificate(id);
  if (resource === 'certificates' && method === 'POST' && action === 'testimonial') return saveTestimonial(id, body.about, body.body, needUser());
  if (method === 'GET' && path === '/testimonials') return publicTestimonials();
  if (resource === 'testimonials' && method === 'PATCH' && id) {
    needAdmin();
    if (!['approved', 'rejected'].includes(body.status)) fail(400, 'Status tidak dikenal.');
    run('update testimonials set status = ? where certificate_id = ? and about = ?', body.status, id, String(body.about ?? ''));
    return { ok: true };
  }
  // Sama dengan submit_signature dan review_signature.
  if (method === 'POST' && path === '/signature') {
    needUser();
    const image = String(body.image ?? '');
    if (image.length > 200000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image)) fail(400, 'Gambar tanda tangan tidak valid.');
    run('insert into signatures (user_id, draft, submitted_at) values (?,?,?) on conflict (user_id) do update set draft = excluded.draft, rejected = 0, submitted_at = excluded.submitted_at', user.id, image, now());
    return { ok: true };
  }
  if (resource === 'signatures' && method === 'PATCH' && id) {
    needAdmin();
    const ok = body.approve === true ? 1 : 0;
    if (!run('update signatures set image = case when ? then draft else image end, draft = null, rejected = ? where user_id = ? and submitted_at = ? and draft is not null', ok, 1 - ok, id, String(body.submitted_at ?? '')).changes) fail(409, 'Tanda tangan ini sudah berubah. Muat ulang halaman, lalu periksa lagi.');
    return { ok: true };
  }
  if (resource === 'profiles' && method === 'GET' && id) return publicProfile(id);
  if (resource === 'certificates' && method === 'PATCH' && id) {
    if (!run('update certificates set is_hidden = ? where id = ? and user_id = ?', body.is_hidden ? 1 : 0, id, needUser().id).changes) fail(404, 'Sertifikat tidak ditemukan.');
    return { ok: true };
  }
  if (resource === 'classes' && method === 'PATCH' && id) {
    needUser();
    const found = get('select * from classes where id = ?', id) ?? fail(404, 'Kelas tidak ditemukan.');
    const status = String(body.status ?? '');
    if (!['pending', 'open', 'cancelled'].includes(status)) fail(400, 'Status tidak dikenal.');
    // Pengajar hanya boleh membatalkan kelasnya; membuka kelas adalah wewenang admin.
    if (!user.is_admin && !(found.teacher_id === user.id && status === 'cancelled')) fail(403, 'Tidak diizinkan.');
    if (status === 'open' && new Date(found.starts_at) <= new Date()) fail(400, 'Waktu mulai kelas ini sudah lewat.');
    if (status === 'open' && found.status !== 'open' && !get('select 1 ok from signatures where user_id = ? and image is not null', found.teacher_id)) fail(400, 'Setujui tanda tangan pengajarnya dulu.');
    run('update classes set status = ? where id = ?', status, id);
    return { ok: true };
  }

  if (resource === 'orders' && method === 'POST' && !id) {
    needUser();
    const found = get('select c.*, t.price_idr, t.sale_price_idr, t.sale_ends_at, t.is_published from classes c join trainings t on t.id = c.training_id where c.id = ?', String(body.class_id ?? ''));
    if (!found || found.status !== 'open' || !found.is_published || new Date(found.starts_at) <= new Date(registrationCutoff())) fail(400, 'Kelas ini tidak dibuka untuk pendaftaran.');
    if (found.teacher_id === user.id) fail(400, 'Kamu pengajar kelas ini.');
    if (get('select 1 ok from orders where class_id = ? and buyer_id = ?', found.id, user.id)) return { ok: true };
    if (paidCount(found.id) >= found.capacity) fail(409, 'Kelas sudah penuh.');
    // Harga dan email tidak diambil dari kiriman pembeli.
    run('insert into orders (id, class_id, buyer_id, buyer_email, amount_idr, created_at) values (?,?,?,?,?,?)', randomUUID(), found.id, user.id, user.email, priceNow(found), now());
    return { ok: true };
  }
  if (resource === 'orders' && id) {
    needUser();
    const order = get('select * from orders where id = ?', id) ?? fail(404, 'Pesanan tidak ditemukan.');
    if (method === 'DELETE') {
      if (order.buyer_id !== user.id || order.status !== 'pending') fail(403, 'Hanya pesanan sendiri yang belum dibayar yang bisa dibatalkan.');
      run('delete from orders where id = ?', id);
      return { ok: true };
    }
    if (method === 'POST' && action === 'paid') {
      needAdmin();
      run('update orders set status = \'paid\', paid_at = ? where id = ?', now(), id);
      return { ok: true };
    }
    // Simulasi pembayaran Lynk.id: mengirim webhook bertanda tangan ke penangan yang sama dengan produksi.
    if (method === 'POST' && action === 'simulate-payment') {
      if (order.buyer_id !== user.id && !user.is_admin) fail(403, 'Tidak diizinkan.');
      const training = get('select t.* from trainings t join classes c on c.training_id = t.id where c.id = ?', order.class_id);
      const refId = randomUUID().replaceAll('-', '');
      const messageId = 'LOCAL_' + Date.now() + '_' + refId.slice(0, 6);
      const payload = { event: 'payment.received', data: { message_action: 'SUCCESS', message_code: '0', message_id: messageId, message_data: {
        createdAt: now(), customer: { email: body.email || order.buyer_email, name: user.full_name, phone: '' },
        items: [{ title: training.lynk_title ?? '', price: priceNow(training), qty: 1, utm_params: { utm_source: 'padepokanagile', utm_content: order.id } }], refId,
        totals: { grandTotal: priceNow(training), totalPrice: priceNow(training), totalItem: 1 },
      } } };
      const raw = JSON.stringify(payload);
      const timestamp = String(Math.floor(Date.now() / 1000));
      return lynkWebhook(raw, timestamp, lynkSignature(timestamp, raw));
    }
  }

  if (resource === 'events' && id && method === 'POST' && action === 'resolve') {
    needAdmin();
    run('update payment_events set resolved_at = ? where id = ?', now(), id);
    return { ok: true };
  }

  if (method === 'POST' && path === '/lynk-webhook') return lynkWebhook(headers.raw, headers.timestamp, headers.signature);
  fail(404, 'Tidak ditemukan.');
}

createServer(async (req, res) => {
  const origin = req.headers.origin;
  const send = (status, body) => {
    res.writeHead(status, {
      'content-type': 'application/json',
      ...(origin && ORIGINS.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'origin' } : {}),
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, PATCH, DELETE',
    });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'OPTIONS') return send(204, {});
  try {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 30_000_000) fail(413, 'Kiriman terlalu besar.'); }
    let body = {};
    if (raw) { try { body = JSON.parse(raw); } catch { fail(400, 'JSON tidak valid.'); } }
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    const user = token ? get('select u.id, u.email, u.full_name, u.is_admin, u.avatar_url, u.headline, u.bio, u.linkedin_url, u.whatsapp from users u join sessions s on s.user_id = u.id where s.token = ?', token) : undefined;
    const path = new URL(req.url, 'http://localhost').pathname.replace(/\/$/, '') || '/';
    send(200, route(req.method, path, body ?? {}, user, { token, raw, timestamp: req.headers['x-lynk-timestamp'], signature: req.headers['x-lynk-signature-v2'] }));
  } catch (error) {
    if (error instanceof HttpError) return send(error.status, { error: error.message });
    console.error(error);
    send(500, { error: 'Terjadi kesalahan di server.' });
  }
// Hanya bisa diakses dari komputer ini: login lokal tidak memeriksa kata sandi.
}).listen(PORT, '127.0.0.1', () => console.log('Backend lokal Padepokan Agile: http://localhost:' + PORT));
