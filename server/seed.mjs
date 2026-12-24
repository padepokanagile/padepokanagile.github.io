// Mengisi backend lokal dengan data contoh. Jalankan: npm run seed
// Bisa diulang: data contoh lama (email @contoh.test dan training buatannya) dihapus dulu. Akun lain tetap ada, begitu juga
// pesanannya di kelas contoh. Kelas yang dibuka akun lain untuk training contoh ikut terhapus.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const db = new DatabaseSync(process.env.DB_FILE || fileURLToPath(new URL('./data.db', import.meta.url)));
db.exec('pragma foreign_keys = on');
for (const column of ['avatar_url', 'headline', 'bio', 'linkedin_url']) {
  try { db.exec('alter table users add column ' + column + ' text'); } catch { /* kolom sudah ada */ }
}
for (const column of ['banner_url', 'owner_id']) {
  try { db.exec('alter table trainings add column ' + column + ' text'); } catch { /* kolom sudah ada */ }
}
const run = (sql, ...args) => db.prepare(sql).run(...args);
const now = new Date();
const iso = date => date.toISOString();
// Hari ke-n dari sekarang, pada jam WIB tertentu.
const at = (days, hour, minute = 0) => {
  const day = new Date(now.getTime() + days * 86400000 + 7 * 3600000).toISOString().slice(0, 10);
  return iso(new Date(day + 'T' + String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0') + ':00+07:00'));
};

// Pesanan akun lain di kelas contoh, dipasang lagi setelah kelasnya dibuat ulang.
const kept = db.prepare("select o.*, t.title, c.starts_at, tu.email teacher_email from orders o join classes c on c.id = o.class_id join trainings t on t.id = c.training_id join users tu on tu.id = c.teacher_id join users b on b.id = o.buyer_id where tu.email like '%@contoh.test' and b.email not like '%@contoh.test'").all();

const old = db.prepare("select id from users where email like '%@contoh.test'").all().map(u => u.id);
for (const id of old) {
  run('delete from orders where buyer_id = ?', id);
  run('delete from classes where teacher_id = ?', id);
  run('delete from users where id = ?', id);
}
run("delete from trainings where description like '%[contoh]%'");
run("delete from payment_events where message_id like 'CONTOH_%'");

const user = (name, slug, headline = null, bio = null) => {
  const id = randomUUID();
  // Wajah ilustrasi di public/avatars, bukan foto orang sungguhan.
  run('insert into users (id, email, full_name, is_admin, avatar_url, headline, bio, created_at) values (?,?,?,0,?,?,?,?)', id, slug + '@contoh.test', name, '/avatars/' + slug + '.svg', headline, bio, iso(now));
  return { id, email: slug + '@contoh.test', name };
};
const [sekar, bayu, laras, dimas, nadia, yoga, tiara, fajar] = [
  ['Sekar Wulandari', 'sekar', 'Agile Coach, 9 tahun mendampingi tim produk',
    'Saya mulai sebagai QA, lalu jadi Scrum Master, dan sekarang mendampingi belasan tim produk di perbankan dan logistik.\n\nDi kelas saya, kita lebih banyak praktik daripada slide. Kamu pulang membawa sesuatu yang bisa langsung dicoba besok pagi di timmu.'],
  ['Bayu Pratama', 'bayu', 'Head of Product, penggemar OKR',
    'Sepuluh tahun membangun produk digital, lima tahun terakhir memimpin tim produk.\n\nSaya pernah menulis OKR yang buruk selama dua tahun sebelum akhirnya paham cara menulis yang benar. Kelas saya merangkum pelajaran itu supaya kamu tidak perlu selama saya.'],
  ['Laras Anindita', 'laras', 'Delivery Lead dan praktisi Kanban',
    'Saya membantu tim operasional dan tim IT merapikan alur kerjanya dengan Kanban.\n\nPercaya bahwa papan yang jujur lebih berguna daripada papan yang cantik. Bawa pekerjaan nyata timmu ke kelas, kita petakan sama-sama.'],
  ['Dimas Saputra', 'dimas', 'Scrum Master di perusahaan rintisan',
    'Baru tiga tahun jadi Scrum Master, masih ingat betul rasanya bingung di Sprint pertama. Itu sebabnya saya suka mengajar pemula.'],
  ['Nadia Kusuma', 'nadia'], ['Yoga Permana', 'yoga'], ['Tiara Maharani', 'tiara'], ['Fajar Nugroho', 'fajar'],
].map(([name, slug, headline, bio]) => user(name, slug, headline, bio));

// Banner ilustrasi ada di public/banners.
const training = (banner, owner, title, description, price, published = 1) => {
  const id = randomUUID();
  run('insert into trainings (id, title, description, duration_minutes, price_idr, lynk_url, lynk_title, banner_url, is_published, owner_id, created_at) values (?,?,?,?,?,?,?,?,?,?,?)',
    id, title, description + ' [contoh]', 60, price, null, title, '/banners/' + banner + '.svg', published, owner.id, iso(now));
  return { id, title, price };
};
const scrum = training('scrum', sekar, 'Scrum Dasar untuk Pemula', 'Kenali peran, acara, dan artefak Scrum lewat simulasi satu Sprint. Cocok untuk yang baru bergabung di tim Scrum.', 75000);
const kanban = training('kanban', laras, 'Kanban Praktis', 'Bikin papan Kanban untuk pekerjaan timmu sendiri, atur batas WIP, dan baca alur kerja dari papan itu.', 65000);
const okr = training('okr', bayu, 'Menulis OKR yang Terukur', 'Latihan menulis Objective dan Key Result dari target tim yang nyata, lengkap dengan cara meninjaunya tiap minggu.', 85000);
const story = training('story', tiara, 'User Story dan Pemecahan Backlog', 'Pecah fitur besar jadi user story kecil yang bisa selesai dalam satu Sprint, dengan kriteria penerimaan yang jelas.', 70000);
const retro = training('retro', laras, 'Retrospektif yang Tidak Membosankan', 'Lima format retrospektif yang bisa langsung dipakai, dan cara memastikan hasilnya benar-benar dikerjakan.', 50000);
training('discovery', tiara, 'Product Discovery untuk Product Owner', 'Wawancara pengguna, peta peluang, dan eksperimen kecil sebelum menulis backlog.', 95000, 0);

const kelas = (t, teacher, startsAt, capacity, status, room) => {
  const id = randomUUID();
  run('insert into classes (id, training_id, teacher_id, starts_at, capacity, meeting_url, status, created_at) values (?,?,?,?,?,?,?,?)',
    id, t.id, teacher.id, startsAt, capacity, 'https://meet.google.com/' + room, status, iso(now));
  return { id, training: t };
};
const scrumA = kelas(scrum, sekar, at(5, 19), 20, 'open', 'contoh-scrum-a');
const scrumB = kelas(scrum, bayu, at(19, 10), 15, 'open', 'contoh-scrum-b');
const kanbanA = kelas(kanban, laras, at(8, 19, 30), 12, 'open', 'contoh-kanban-a');
const okrA = kelas(okr, bayu, at(12, 20), 3, 'open', 'contoh-okr-a');
const storyA = kelas(story, sekar, at(15, 19), 20, 'open', 'contoh-story-a');
kelas(retro, laras, at(22, 19), 20, 'pending', 'contoh-retro-a');
kelas(kanban, dimas, at(26, 13), 10, 'pending', 'contoh-kanban-b');
kelas(retro, sekar, at(3, 19), 20, 'cancelled', 'contoh-retro-b');

// Kelas yang sudah selesai, untuk tab Riwayat.
const pastScrum = kelas(scrum, sekar, at(-34, 19), 20, 'open', 'contoh-scrum-lama');
const pastRetro = kelas(retro, laras, at(-20, 19), 20, 'open', 'contoh-retro-lama');
const pastStory = kelas(story, bayu, at(-9, 10), 15, 'open', 'contoh-story-lama');

const order = (k, buyer, paid) => run(
  'insert into orders (id, class_id, buyer_id, buyer_email, amount_idr, status, lynk_ref_id, paid_at, created_at) values (?,?,?,?,?,?,?,?,?)',
  randomUUID(), k.id, buyer.id, buyer.email, k.training.price, paid ? 'paid' : 'pending', paid ? randomUUID().replaceAll('-', '') : null, paid ? iso(now) : null, iso(now));
for (const buyer of [dimas, nadia, yoga, tiara, fajar]) order(scrumA, buyer, true);
for (const buyer of [nadia, tiara]) order(kanbanA, buyer, true);
for (const buyer of [dimas, yoga, fajar]) order(okrA, buyer, true); // kelas ini penuh
for (const buyer of [nadia, yoga, tiara]) order(pastScrum, buyer, true);
for (const buyer of [nadia, dimas, fajar]) order(pastRetro, buyer, true);
for (const buyer of [nadia, tiara]) order(pastStory, buyer, true);
order(scrumB, laras, true);
order(storyA, nadia, false);
order(storyA, yoga, false);
order(kanbanA, fajar, false);

for (const o of kept) {
  const match = db.prepare('select c.id, c.starts_at from classes c join trainings t on t.id = c.training_id join users u on u.id = c.teacher_id where t.title = ? and u.email = ?').all(o.title, o.teacher_email)
    .sort((a, b) => Math.abs(new Date(a.starts_at) - new Date(o.starts_at)) - Math.abs(new Date(b.starts_at) - new Date(o.starts_at)))[0];
  if (match) run('insert or ignore into orders (id, class_id, buyer_id, buyer_email, amount_idr, status, lynk_ref_id, paid_at, created_at) values (?,?,?,?,?,?,?,?,?)',
    o.id, match.id, o.buyer_id, o.buyer_email, o.amount_idr, o.status, o.lynk_ref_id, o.paid_at, o.created_at);
  else console.warn('Pesanan ' + o.buyer_email + ' untuk ' + o.title + ' tidak bisa dipasang lagi.');
}

// Pembayaran yang emailnya tidak cocok dengan pesanan mana pun, untuk daftar "belum cocok" di tab Admin.
const payload = { event: 'payment.received', data: { message_action: 'SUCCESS', message_id: 'CONTOH_1' } };
run('insert into payment_events (id, message_id, ref_id, email, item_titles, grand_total, payload, created_at) values (?,?,?,?,?,?,?,?)',
  randomUUID(), 'CONTOH_1', 'contohref001', 'yoga.kantor@contoh.test', JSON.stringify([story.title]), story.price, JSON.stringify(payload), iso(now));

const count = table => db.prepare('select count(*) n from ' + table).get().n;
console.log('Data contoh terisi:', ['users', 'trainings', 'classes', 'orders', 'payment_events'].map(t => t + ' ' + count(t)).join(', '));
