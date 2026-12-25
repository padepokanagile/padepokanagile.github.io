import calendarIcon from 'bootstrap-icons/icons/calendar-event.svg?raw';
import clockIcon from 'bootstrap-icons/icons/clock.svg?raw';
import videoIcon from 'bootstrap-icons/icons/camera-video.svg?raw';
import linkedinIcon from 'bootstrap-icons/icons/linkedin.svg?raw';
import * as backend from './backend';
import { bannerField, type BannerField } from './banner-field';
import { richField, type RichField } from './rich-field';
import { excerpt } from './rich-text';
import { canRegister, lateNote } from './late';
import { onSale, priceNow, rupiah, saleEnd, slashed } from './price';
import { signatureField, type SignatureField } from './signature-field';
import { forgetWish, wantToBuy, wish } from './purchase';
import { normalizeWhatsapp, showWhatsapp } from './whatsapp';
import type { About, Class, Order, State, Testimonial, Training } from './types';

const root = document.getElementById('app')!;
const account = document.getElementById('account')!;
const heroExtra = document.getElementById('hero-extra')!;
const dialog = document.getElementById('profile') as HTMLDialogElement;
const payDialog = document.getElementById('pay') as HTMLDialogElement;
const whatsappDialog = document.getElementById('whatsapp') as HTMLDialogElement;
let state: State | null = null;
let tab = location.hash.slice(1) || 'jadwal';
let notice: { text: string; bad?: boolean } | null = null;
let editing: string | null = null;
let bannerInput: BannerField | null = null; // dipertahankan saat halaman digambar ulang, supaya gambar pilihan tidak hilang
let descriptionInput: RichField | null = null; // sama seperti bannerInput
let signatureInput: SignatureField | null = null; // sama seperti bannerInput
let resigning = false; // sedang mengganti tanda tangan yang sudah ada
let paying: string | null = null; // kelas yang pembayarannya sedang tampil di pop-up
let filter = '';
let day = ''; // tanggal terpilih di kalender, YYYY-MM-DD (WIB)
let month = ''; // bulan yang tampil di kalender, YYYY-MM
let busy = false; // mencegah klik ganda mengirim permintaan dua kali
let mine: 'ikuti' | 'riwayat' | 'profil' = 'ikuti'; // bagian di tab Kelas saya (sebagai peserta)
let teach: 'mendatang' | 'selesai' | 'batal' | 'baru' | 'training' | 'ttd' = 'mendatang'; // bagian di tab Mengajar
const opened = new Map<string, boolean>(); // baris kelas yang dibuka atau ditutup pengguna, supaya tetap begitu saat halaman digambar ulang

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
// Tautan berasal dari isian pengguna, jadi hanya https yang boleh menjadi href.
const link = (value: unknown) => /^https:\/\//i.test(String(value ?? '')) ? esc(value) : '#';
const wib = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('id-ID', { ...options, timeZone: 'Asia/Jakarta' });
const dateFormat = wib({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const when = (iso: string) => dateFormat.format(new Date(iso)) + ' WIB';
const part = (iso: string, options: Intl.DateTimeFormatOptions) => wib(options).format(new Date(iso));
const statusLabel = { pending: 'Menunggu persetujuan admin', open: 'Dibuka', cancelled: 'Dibatalkan' };
const icon = (svg: string) => `<span class="icon" aria-hidden="true">${svg}</span>`;

// Warna aksen tiap training, tetap sama setiap kali dimuat.
const accents = ['#2653a4', '#e69532', '#168049', '#c13584', '#7a4bc2', '#b5391f'];
const accent = (id: string) => accents[[...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % accents.length];

// Wajah pengguna: foto profil kalau ada, kalau tidak inisial namanya.
function face(name: string, url: string | null | undefined, size = 44) {
  const style = `style="--s:${size}px"`;
  if (url && /^(https:\/\/|\/avatars\/)/.test(url)) return `<img class="face" ${style} width="${size}" height="${size}" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => word[0] ?? '').join('').toUpperCase();
  return `<span class="face initials" ${style} aria-hidden="true">${esc(initials)}</span>`;
}

// Banner training: gambarnya kalau ada, kalau tidak corak dengan warna aksen training itu.
function banner(t: Training) {
  if (t.banner_url && /^(https:\/\/|\/banners\/|data:image\/jpeg;base64,)/.test(t.banner_url)) return `<div class="banner"><img src="${esc(t.banner_url)}" alt="" loading="lazy" referrerpolicy="no-referrer"></div>`;
  return `<div class="banner auto" aria-hidden="true"><span>${esc(t.title.trim()[0]?.toUpperCase())}</span></div>`;
}

const training = (id: string) => state!.trainings.find(t => t.id === id);
const myOrder = (classId: string) => state!.orders.find(o => o.class_id === classId && o.buyer_id === state!.user?.id);
const upcoming = (c: Class) => new Date(c.starts_at) > new Date();
// Tanggal WIB sebuah waktu, sebagai YYYY-MM-DD.
const dayKey = (date: string | Date) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Jakarta' }).format(new Date(date));
const dayLabel = (key: string, options: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }) => new Intl.DateTimeFormat('id-ID', { ...options, timeZone: 'UTC' }).format(new Date(key + 'T00:00:00Z'));
const openClasses = () => state!.classes.filter(c => c.status === 'open' && canRegister(c.starts_at) && training(c.training_id)?.is_published);
// Selesai dihitung dari waktu mulai ditambah durasi, supaya tautan ruang tetap ada selama kelas berlangsung.
const finished = (c: Class) => new Date(c.starts_at).getTime() + (training(c.training_id)?.duration_minutes ?? 60) * 60000 < Date.now();

// Id pesanan ikut di tautan checkout. Lynk.id mengembalikannya di webhook, jadi pembayaran langsung dikenali.
function checkoutLink(order: Order, t: Training) {
  if (!/^https:\/\//i.test(t.lynk_url ?? '')) return '#';
  const url = new URL(t.lynk_url!);
  url.searchParams.set('utm_source', 'padepokanagile');
  url.searchParams.set('utm_content', order.id);
  return esc(url.href);
}

// Yang ditagih Lynk.id adalah harga saat dibayar, jadi itu yang ditampilkan untuk pesanan yang belum lunas.
const toPay = (order: Order) => { const t = training(state!.classes.find(c => c.id === order.class_id)?.training_id ?? ''); return t ? priceNow(t) : order.amount_idr; };

// Di kartu cukup status dan satu tombol. Pembayarannya sendiri ada di pop-up.
function payPrompt(order: Order) {
  return `<div class="buy"><div class="price">${rupiah(toPay(order))}<span>Menunggu pembayaran</span></div><button class="btn gold" data-do="pay" data-id="${order.class_id}">Bayar sekarang</button></div>`;
}

// Pop-up pembayaran untuk kelas di `paying`, digambar ulang bersama halaman.
function renderPay() {
  const c = state!.classes.find(k => k.id === paying);
  const t = c && training(c.training_id);
  const order = c && myOrder(c.id);
  if (!c || !t || !order || c.status === 'cancelled') { paying = null; payDialog.close(); return; }
  const focused = payDialog.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.do : null;
  const close = '<button class="close" data-do="close-pay" aria-label="Tutup">×</button>';
  const about = `<p class="muted"><b>${esc(t.title)}</b><br>${when(c.starts_at)}</p>`;
  payDialog.innerHTML = order.status === 'paid'
    ? `${close}<h2 id="pay-title">Kamu sudah terdaftar</h2>${about}
      <p>Pembayaranmu sudah kami terima.${c.meeting_url ? ' Tautan ruang kelas juga ada di tab Kelas saya.' : ''}</p>
      ${c.meeting_url ? `<a class="btn wide" href="${link(c.meeting_url)}" target="_blank" rel="noopener">${icon(videoIcon)}Masuk ke ruang kelas</a>` : ''}`
    : `${close}<h2 id="pay-title">Selesaikan pembayaran</h2>${about}
      <p class="total">${rupiah(toPay(order))} ${onSale(t) ? `<del>${rupiah(t.price_idr)}</del>` : ''}</p>
      ${t.lynk_url ? `<a class="btn gold wide" data-do="checkout" href="${checkoutLink(order, t)}" target="_blank" rel="noopener" autofocus>Bayar di Lynk.id</a>
      <p class="muted hint">Sebaiknya pakai email <b>${esc(order.buyer_email)}</b> saat checkout.</p>` : '<p class="muted">Tautan Lynk.id belum diisi admin.</p>'}
      ${notice ? `<p class="notice ${notice.bad ? 'bad' : ''}" role="status">${esc(notice.text)}</p>` : ''}
      <div class="after">
        <button class="btn ghost" data-do="refresh" data-id="${order.id}">Sudah bayar? Cek status</button>
        ${state!.local ? `<button class="btn ghost" data-do="simulate" data-id="${order.id}">Simulasikan pembayaran (lokal)</button>` : ''}
        <button class="textlink" data-do="cancel-order" data-id="${order.id}">Batalkan pesanan</button>
      </div>`;
  if (!payDialog.open) payDialog.showModal();
  else if (focused) (payDialog.querySelector<HTMLElement>(`[data-do="${focused}"]`) ?? payDialog.querySelector<HTMLElement>('.close'))?.focus();
}

const pageLink = (t: Training) => t.is_published ? `<a class="title" href="/kelas/${esc(t.slug)}/">${esc(t.title)}</a>` : esc(t.title);

// Cuplikannya saja; gambar, kartu, dan lipatannya ada di halaman training.
function teaser(t: Training) {
  const text = excerpt(t.description);
  if (!text) return '';
  return `<p class="desc">${esc(text)}</p>${t.is_published ? `<p><a class="textlink" href="/kelas/${esc(t.slug)}/" aria-label="Selengkapnya tentang ${esc(t.title)}">Selengkapnya</a></p>` : ''}`;
}

function cardTop(c: Class, t: Training) {
  return `<div class="top">
      <div class="date"><b>${part(c.starts_at, { day: 'numeric' })}</b><span>${part(c.starts_at, { month: 'short' })}</span></div>
      <div>
        <h3>${pageLink(t)}</h3>
        <p class="meta">${icon(calendarIcon)}${part(c.starts_at, { weekday: 'long' })}, ${part(c.starts_at, { hour: '2-digit', minute: '2-digit' })} WIB</p>
        <p class="meta">${icon(clockIcon)}${t.duration_minutes} menit ${icon(videoIcon)}Online</p>
      </div>
    </div>`;
}

function classCard(c: Class) {
  const t = training(c.training_id);
  if (!t) return '';
  const order = myOrder(c.id);
  const left = Math.max(c.capacity - c.paid, 0);
  const full = left === 0;
  let action = '';
  if (order && c.status === 'cancelled') action = `<p><span class="tag cancelled">Dibatalkan</span></p>${order.status === 'paid' ? '<p class="muted">Kelas ini dibatalkan. Hubungi <a class="textlink" href="mailto:pendekar.agile@gmail.com">pendekar.agile@gmail.com</a> soal pembayaranmu.</p>' : ''}`;
  else if (order?.status === 'paid') action = `<p class="ok">Kamu sudah terdaftar.</p>${c.meeting_url ? `<a class="btn" href="${link(c.meeting_url)}" target="_blank" rel="noopener">${icon(videoIcon)}Masuk ke ruang kelas</a>` : ''}`;
  else if (order) action = payPrompt(order);
  else if (c.teacher_id === state!.user?.id) action = '<p class="muted">Kamu pengajar kelas ini.</p>';
  else action = `<div class="buy"><div class="price">${onSale(t) ? `<div>${slashed(t)}</div>` : ''}${rupiah(priceNow(t))}<span>per orang</span>${saleEnd(t) ? `<span class="end">${saleEnd(t)}</span>` : ''}</div>${full ? '<span class="tag cancelled">Penuh</span>' : `<button class="btn gold" data-do="buy" data-id="${c.id}">Daftar</button>`}</div>`;
  const late = !order && !full && c.teacher_id !== state!.user?.id ? lateNote(c.starts_at) : '';
  return `<article class="card" id="kelas-${c.id}" style="--c:${accent(t.id)}">
    ${banner(t)}
    <div class="info">${cardTop(c, t)}
    <button class="teacher" data-do="profile" data-id="${c.teacher_id}" aria-label="Lihat profil ${esc(c.teacher_name)}">${face(c.teacher_name, c.teacher_avatar, 48)}<div><span>Pengajar</span><strong>${esc(c.teacher_name)}</strong>${c.teacher_headline ? `<em>${esc(c.teacher_headline)}</em>` : ''}<i>Lihat profil</i></div></button></div>
    ${teaser(t)}
    <div class="seats"><div class="bar"><i style="width:${Math.min(100, Math.round(c.paid / c.capacity * 100))}%"></i></div><span>${full ? 'Semua kursi terisi' : `Sisa ${left} dari ${c.capacity} kursi`}</span></div>
    ${late ? `<p class="muted">${late}</p>` : ''}
    ${action}
  </article>`;
}

// Kelas yang sudah lewat: ringkas, tanpa sisa kursi dan tautan ruang.
const aboutLabel: Record<About, string> = { class: 'Testimoni untuk kelas', teacher: 'Testimoni untuk pengajar' };
// Kunci "<id sertifikat>:<jenis>" dipakai formulir dan tombolnya.
const testimonialKey = (key: string) => key.split(':') as [string, About];
function testimonialForm(certificateId: string, about: About, teacherName: string) {
  const r = state!.reviews.find(r => r.certificate_id === certificateId && r.about === about);
  const status = r && { pending: 'Menunggu persetujuan admin', approved: 'Tampil di situs', rejected: 'Tidak ditampilkan' }[r.status];
  const key = certificateId + ':' + about;
  return `<form class="testimonial-form" data-form="testimonial" data-key="${key}">
    <label>${aboutLabel[about]}${status ? ` <span class="tag ${r.status === 'approved' ? 'open' : r.status === 'rejected' ? 'cancelled' : ''}">${status}</span>` : ''}
      <textarea name="body" rows="3" maxlength="500" required placeholder="${about === 'class' ? 'Apa yang paling berguna dari kelas ini?' : `Bagaimana cara ${esc(teacherName)} mengajar?`}">${esc(r?.body)}</textarea></label>
    <div class="row"><button class="btn ghost">${r ? 'Simpan perubahan' : 'Kirim testimoni'}</button>${r ? `<button type="button" class="textlink" data-do="delete-testimonial" data-id="${key}">Hapus</button>` : ''}</div>
  </form>`;
}

const quotes = (list: Testimonial[]) => `<ul class="quotes">${list.map(q => `<li><p>“${esc(q.body)}”</p><div class="who">${face(q.name, q.avatar_url, 40)}<div><b>${esc(q.name)}</b><span class="muted">${q.headline ? esc(q.headline) + '<br>' : ''}Kelas ${esc(q.training_title)}</span></div></div></li>`).join('')}</ul>`;

function pastCard(c: Class) {
  const t = training(c.training_id);
  if (!t) return '';
  const next = openClasses().some(k => k.training_id === t.id);
  const cert = state!.certificates.find(s => s.class_id === c.id && s.user_id === state!.user?.id);
  return `<article class="card" style="--c:${accent(t.id)}">
    ${banner(t)}
    <div class="info">${cardTop(c, t)}
    <button class="teacher" data-do="profile" data-id="${c.teacher_id}" aria-label="Lihat profil ${esc(c.teacher_name)}">${face(c.teacher_name, c.teacher_avatar, 48)}<div><span>Pengajar</span><strong>${esc(c.teacher_name)}</strong><i>Lihat profil</i></div></button></div>
    <div class="row"><span class="tag open">Selesai</span><span class="muted">${part(c.starts_at, { day: 'numeric', month: 'long', year: 'numeric' })}</span>${next ? `<button class="textlink" data-do="again" data-id="${t.id}">Lihat jadwal berikutnya</button>` : ''}</div>
    ${cert ? `<a class="btn gold" href="/sertifikat/#${cert.id}" target="_blank" rel="noopener">Lihat sertifikat</a>` : '<p class="muted">Sertifikat terbit setelah pengajar mencatat kehadiranmu.</p>'}
    ${cert ? `${testimonialForm(cert.id, 'class', c.teacher_name)}${testimonialForm(cert.id, 'teacher', c.teacher_name)}
    <p class="muted">Keduanya opsional. Setelah disetujui admin, testimoni untuk kelas tampil di beranda dan halaman kelas, dan testimoni untuk pengajar tampil di profil pengajar, bersama nama, foto, dan peranmu.</p>` : ''}
  </article>`;
}

function teachers() {
  const byTeacher = new Map<string, { id: string; name: string; avatar: string | null; headline: string | null; count: number }>();
  for (const c of openClasses()) {
    const entry = byTeacher.get(c.teacher_id) ?? { id: c.teacher_id, name: c.teacher_name, avatar: c.teacher_avatar, headline: c.teacher_headline, count: 0 };
    entry.count++;
    byTeacher.set(c.teacher_id, entry);
  }
  return [...byTeacher.values()];
}

function showProfile(teacherId: string) {
  const classes = state!.classes.filter(c => c.teacher_id === teacherId);
  const c = classes[0];
  if (!c) return;
  const open = classes.filter(c => c.status === 'open' && canRegister(c.starts_at));
  const said = state!.testimonials.filter(q => q.about === 'teacher' && q.teacher_id === teacherId).slice(0, 5);
  dialog.innerHTML = `<button class="close" data-do="close-profile" aria-label="Tutup">×</button>
    <div class="head">${face(c.teacher_name, c.teacher_avatar, 112)}
      <div><h2>${esc(c.teacher_name)}</h2>${c.teacher_headline ? `<p class="headline">${esc(c.teacher_headline)}</p>` : ''}
      ${c.teacher_linkedin ? `<a class="linkedin" href="${link(c.teacher_linkedin)}" target="_blank" rel="noopener">${icon(linkedinIcon)}LinkedIn</a>` : ''}</div>
    </div>
    ${c.teacher_bio ? `<p class="bio">${esc(c.teacher_bio)}</p>` : '<p class="muted">Pengajar ini belum menulis bio.</p>'}
    ${open.length ? `<h3>Kelas mendatang</h3><ul class="upcoming">${open.map(k => `<li style="--c:${accent(k.training_id)}"><b>${esc(training(k.training_id)?.title)}</b><span>${when(k.starts_at)}</span></li>`).join('')}</ul>` : ''}
    ${said.length ? `<h3>Kata peserta</h3>${quotes(said)}` : ''}`;
  dialog.showModal();
}

const whatsappPromise = 'Kami hanya memakainya untuk menghubungimu soal kelas yang kamu beli, misalnya kalau jadwalnya berubah atau pembayaranmu perlu dicek. Bukan untuk spam atau promosi.';
const instagram = '<a class="textlink" href="https://www.instagram.com/padepokanagile/" target="_blank" rel="noopener">@padepokanagile</a>';
const whatsappField = (value: string) => `<label>Nomor WhatsApp<input type="tel" name="whatsapp" required maxlength="25" autocomplete="tel" placeholder="0812 3456 7890" value="${esc(value)}"></label>`;
const whatsappLink = (digits: string | null) => digits ? `<br><a class="textlink" href="https://wa.me/${esc(digits)}" target="_blank" rel="noopener">WhatsApp ${esc(showWhatsapp(digits))}</a>` : '';
const needsWhatsapp = () => !!state?.user && !state.user.whatsapp;

// Wajib: pop-up ini tidak bisa ditutup sebelum nomornya diisi, selain dengan keluar. Digambar sekali, supaya ketikannya tidak hilang.
function renderWhatsapp() {
  if (!needsWhatsapp()) { if (whatsappDialog.open) whatsappDialog.close(); return; }
  if (!whatsappDialog.open) {
    whatsappDialog.innerHTML = `<h2 id="whatsapp-title">Isi nomor WhatsApp-mu dulu, ya</h2>
      <p>${whatsappPromise}</p>
      <form data-form="whatsapp">${whatsappField('')}
        <p class="notice bad" role="alert" hidden></p>
        <button class="btn gold">Simpan dan lanjut</button></form>
      <p class="muted">Nomormu hanya bisa dilihat admin dan pengajar kelas yang sudah kamu bayar. Selengkapnya di <a class="textlink" href="/privasi/" target="_blank">Kebijakan Privasi</a>.</p>
      <p class="muted">Mau tahu kabar dan kelas terbaru? Ikuti Instagram ${instagram}.</p>
      <button class="textlink" data-do="logout">Keluar</button>`;
    whatsappDialog.showModal();
  }
  const error = whatsappDialog.querySelector<HTMLElement>('.notice')!;
  error.hidden = !notice?.bad;
  error.textContent = notice?.bad ? notice.text : '';
}

function profileForm() {
  const user = state!.user!;
  return `<h2>Profil saya</h2>
    <form class="form panel" data-form="profile">
      <div class="who">${face(user.full_name, user.avatar_url, 64)}<p class="muted">Profil ini tampil di profil publikmu dan ke calon peserta saat kamu mengajar. Ceritakan pengalamanmu supaya mereka yakin mendaftar.</p></div>
      <label>Nama<input name="full_name" required maxlength="100" value="${esc(user.full_name)}"></label>
      <label>Peran atau keahlian<input name="headline" maxlength="120" placeholder="Contoh: Agile Coach, 5 tahun mendampingi tim produk" value="${esc(user.headline)}"></label>
      <label>Bio<textarea name="bio" rows="5" maxlength="1200" placeholder="Pengalamanmu, cara mengajarmu, dan apa yang dibawa pulang peserta.">${esc(user.bio)}</textarea></label>
      <label>Tautan LinkedIn<input type="url" name="linkedin_url" placeholder="https://www.linkedin.com/in/..." pattern="https://.*" value="${esc(user.linkedin_url)}"></label>
      <button class="btn gold">Simpan profil</button>
    </form>
    <h2>Nomor WhatsApp</h2>
    <form class="form panel" data-form="whatsapp">
      <p class="muted">${whatsappPromise} Nomor ini tidak tampil di profil publikmu.</p>
      ${whatsappField(user.whatsapp ? showWhatsapp(user.whatsapp) : '')}
      <button class="btn gold">Simpan nomor</button>
      <p class="muted">Kabar dan kelas terbaru ada di Instagram ${instagram}.</p>
    </form>`;
}

function calendar(open: Class[]) {
  const today = dayKey(new Date());
  const byDay = new Map<string, Class[]>();
  for (const c of open) byDay.set(dayKey(c.starts_at), [...(byDay.get(dayKey(c.starts_at)) ?? []), c]);
  const keys = [...byDay.keys()].sort();
  const firstMonth = today.slice(0, 7);
  const lastMonth = keys[keys.length - 1].slice(0, 7);
  // Awalnya tampilkan bulan kelas terdekat.
  if (!month || month < firstMonth || month > lastMonth) month = keys[0].slice(0, 7);
  const [year, m] = month.split('-').map(Number);
  const offset = (new Date(Date.UTC(year, m - 1, 1)).getUTCDay() + 6) % 7; // Senin di kolom pertama
  const length = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const cells = Array.from({ length }, (_, i) => {
    const key = month + '-' + String(i + 1).padStart(2, '0');
    const classes = byDay.get(key);
    const mark = key === today ? ' today' : '';
    if (!classes) return `<span class="day${mark}${key < today ? ' past' : ''}">${i + 1}</span>`;
    return `<button class="day has${mark}" data-do="day" data-id="${key}" aria-pressed="${key === day}" aria-label="${dayLabel(key)}, ${classes.length} kelas">${i + 1}<span class="dots">${classes.slice(0, 3).map(c => `<i style="--c:${accent(c.training_id)}"></i>`).join('')}</span></button>`;
  });
  const pendekar = teachers();
  const picked = byDay.get(day);
  return `<div class="calendar">
    <div class="cal-head"><button data-do="month" data-id="-1" aria-label="Bulan sebelumnya" ${month <= firstMonth ? 'disabled' : ''}>‹</button><strong aria-live="polite">${dayLabel(month + '-01', { month: 'long', year: 'numeric' })}</strong><button data-do="month" data-id="1" aria-label="Bulan berikutnya" ${month >= lastMonth ? 'disabled' : ''}>›</button></div>
    <div class="cal-grid">${['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map(name => `<span class="dow">${name}</span>`).join('')}${'<span></span>'.repeat(offset)}${cells.join('')}</div>
    <div class="cal-foot">${picked
      ? picked.map(c => `<button class="pick" data-do="goto" data-id="${c.id}" style="--c:${accent(c.training_id)}">${face(c.teacher_name, c.teacher_avatar, 36)}<span><b>${esc(training(c.training_id)?.title)}</b>${part(c.starts_at, { hour: '2-digit', minute: '2-digit' })} WIB · ${esc(c.teacher_name)}</span></button>`).join('')
      : `<div class="summary"><div class="stack">${pendekar.slice(0, 5).map(p => face(p.name, p.avatar, 36)).join('')}</div><p><b>${pendekar.length} Pendekar</b>, <b>${open.length} kelas</b> mendatang. Pilih tanggal yang bertanda.</p></div>`}</div>
  </div>`;
}

function viewSchedule() {
  const open = openClasses();
  const offered = state!.trainings.filter(t => open.some(c => c.training_id === t.id));
  if (filter && !offered.some(t => t.id === filter)) filter = '';
  const shown = day ? open.filter(c => dayKey(c.starts_at) === day) : filter ? open.filter(c => c.training_id === filter) : open;
  const withoutClass = state!.trainings.filter(t => t.is_published && !offered.includes(t));
  const pendekar = teachers();
  const said = state!.testimonials.filter(q => q.about === 'class').slice(0, 6);
  return `${pendekar.length ? `<section class="pendekar">
      <h2>Pendekar yang mengajar</h2>
      <ul>${pendekar.map(p => `<li><button data-do="profile" data-id="${p.id}">${face(p.name, p.avatar, 84)}<strong>${esc(p.name)}</strong>${p.headline ? `<span>${esc(p.headline)}</span>` : ''}<span class="count">${p.count} kelas · lihat profil</span></button></li>`).join('')}</ul>
    </section>` : ''}
    <h2>Jadwal kelas</h2>
    ${offered.length > 1 || day ? `<div class="chips"><button data-do="filter" data-id="" ${filter || day ? '' : 'aria-pressed="true"'}>Semua</button>${day ? `<button data-do="filter" data-id="" aria-pressed="true" aria-label="Hapus pilihan tanggal">${dayLabel(day)} ×</button>` : ''}${offered.map(t => `<button data-do="filter" data-id="${t.id}" style="--c:${accent(t.id)}" ${filter === t.id ? 'aria-pressed="true"' : ''}>${esc(t.title)}</button>`).join('')}</div>` : ''}
    ${shown.length ? `<div class="grid">${shown.map(classCard).join('')}</div>` : '<p class="empty">Belum ada kelas yang dibuka.</p>'}
    ${said.length ? `<h2>Kata peserta</h2>${quotes(said)}` : ''}
    ${withoutClass.length ? `<h2>Belum ada jadwalnya</h2>
      <p class="muted">Kuasai topiknya? Buka kelasmu sendiri.</p>
      <div class="grid">${withoutClass.map(t => `<article class="card slim" style="--c:${accent(t.id)}">
        ${banner(t)}
        <h3>${pageLink(t)}</h3>
        <p class="meta">${icon(clockIcon)}${t.duration_minutes} menit · ${rupiah(priceNow(t))} ${slashed(t)}</p>
        ${teaser(t)}
        <button class="btn ghost" data-do="open-class">Buka kelas untuk training ini</button>
      </article>`).join('')}</div>` : ''}`;
}

// Daftar hadir untuk pengajar, tersedia sejak kelas dimulai. Yang dicentang mendapat sertifikat.
function attendance(c: Class, people: Order[]) {
  return `<form class="attendance" data-form="attendance" data-key="${c.id}">
    <p class="muted">Centang peserta yang hadir. Mereka langsung mendapat sertifikat, dan komentarmu ikut tercetak di sana. Siapa pun yang punya tautan sertifikatnya bisa membacanya.</p>
    <ul class="people">${people.map(o => {
      const s = state!.certificates.find(s => s.class_id === c.id && s.user_id === o.buyer_id);
      return `<li>${face(o.buyer_name, o.buyer_avatar, 32)}<div>
        <label class="check"><input type="checkbox" name="hadir:${o.buyer_id}" ${s ? 'checked' : ''}> <span>${esc(o.buyer_name)}<br><span class="muted">${esc(o.buyer_email)}</span>${whatsappLink(o.buyer_whatsapp)}</span></label>
        <textarea name="komentar:${o.buyer_id}" rows="2" maxlength="300" placeholder="Komentar untuk sertifikat (opsional)" aria-label="Komentar untuk ${esc(o.buyer_name)}">${esc(s?.comment)}</textarea>
        ${s ? `<a class="textlink" href="/sertifikat/#${s.id}" target="_blank" rel="noopener">Lihat sertifikat</a>` : ''}
      </div></li>`; }).join('')}</ul>
    <div class="row"><button class="btn gold">Simpan kehadiran</button>${people.length > 1 ? '<button type="button" class="btn ghost" data-do="check-all">Centang semua</button>' : ''}</div>
  </form>`;
}

const signatureOf = (userId: string) => state!.signatures.find(s => s.user_id === userId);
const signatureImage = (src: string | null | undefined, name: string) => /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(src ?? '') ? `<img class="signature" src="${src}" alt="Tanda tangan ${esc(name)}">` : '';

// Tanda tangan pengajar dan Product Owner. Yang lama tetap tercetak sampai penggantinya disetujui.
function signaturePanel() {
  const user = state!.user!, s = signatureOf(user.id);
  const asking = resigning || !(s?.image || s?.draft);
  const shown = s?.draft ?? s?.image;
  return `<h2 id="tanda-tangan">Tanda tangan saya</h2>
    <div class="form panel">
      <p class="muted">Tanda tanganmu tercetak di sertifikat peserta sebagai pengajar atau Product Owner, setelah diperiksa admin. Siapa pun yang punya tautan sertifikatnya bisa melihatnya.</p>
      ${s?.rejected ? '<p><span class="tag cancelled">Ditolak admin</span> Kirim lagi tanda tangan yang jelas dan sesuai dengan namamu.</p>' : ''}
      ${shown && !asking ? `<p><span class="tag ${s!.draft ? '' : 'open'}">${s!.draft ? 'Menunggu persetujuan admin' : 'Disetujui'}</span></p>${signatureImage(shown, user.full_name)}
        <div class="row"><button class="btn ghost" data-do="resign">Ganti tanda tangan</button></div>` : ''}
      ${asking ? `<form class="form" data-form="signature"><p class="muted">Gambar di kotak ini, atau pilih foto tanda tangan bertinta gelap di kertas putih.</p><div id="signature-input"></div>
        <div class="row"><button class="btn gold">Kirim tanda tangan</button>${resigning ? '<button type="button" class="btn ghost" data-do="keep-signature">Batal</button>' : ''}</div></form>` : ''}
    </div>`;
}

// Sertifikat milik pengguna, di bagian Profil saya.
function myCertificates() {
  const mine = state!.certificates.filter(s => s.user_id === state!.user!.id);
  const shown = mine.some(s => !s.is_hidden);
  return `<h2>Sertifikat saya</h2>
    ${mine.length ? `<p class="muted">${shown ? `Sertifikat yang tampil bisa dilihat siapa pun di <a class="textlink" href="/profil/#${state!.user!.id}" target="_blank" rel="noopener">profil publikmu</a>, bersama nama, foto, peran, bio, dan LinkedIn-mu.` : 'Semua sertifikatmu disembunyikan dari profil publik.'} Sertifikat yang disembunyikan tetap bisa dibuka lewat tautannya.</p>
    <table>${mine.map(s => `<tr>
      <td><b>${esc(s.training_title)}</b><br><span class="muted">${part(s.held_at, { day: 'numeric', month: 'long', year: 'numeric' })} · ${esc(s.teacher_name)}</span></td>
      <td><span class="tag ${s.is_hidden ? 'cancelled' : 'open'}">${s.is_hidden ? 'Disembunyikan' : 'Tampil'}</span></td>
      <td><div class="row"><a class="btn ghost" href="/sertifikat/#${s.id}" target="_blank" rel="noopener">Lihat</a><button class="btn ghost" data-do="${s.is_hidden ? 'show-cert' : 'hide-cert'}" data-id="${s.id}">${s.is_hidden ? 'Tampilkan' : 'Sembunyikan'}</button></div></td>
    </tr>`).join('')}</table>` : '<p class="empty">Belum ada. Sertifikat terbit setelah pengajar mencatat kehadiranmu.</p>'}`;
}

// Training yang isinya menjadi tanggung jawab pengguna sebagai Product Owner.
function viewOwned(owned: Training[]) {
  const t = owned.find(t => t.id === editing);
  return `<h2>Training yang saya pegang</h2>
    <p class="muted">Kamu Product Owner training ini, jadi kamu bertanggung jawab atas isinya. Harga dan penayangannya diatur admin.</p>
    <table>${owned.map(t => `<tr>
      <td><div class="who" style="--c:${accent(t.id)}">${banner(t)}<div><b>${esc(t.title)}</b><br><span class="muted">${t.duration_minutes} menit</span></div></div></td>
      <td><span class="tag ${t.is_published ? 'open' : 'cancelled'}">${t.is_published ? 'Tampil' : 'Draf'}</span></td>
      <td><div class="row"><button class="btn ghost" data-do="edit" data-id="${t.id}">Ubah isi</button>${t.is_published ? `<a class="textlink" href="/kelas/${esc(t.slug)}/" target="_blank" rel="noopener">Lihat halaman</a>` : ''}</div></td>
    </tr>`).join('')}</table>
    ${t ? trainingForm(t) : ''}`;
}

function subnav(label: string, action: string, current: string, items: readonly (readonly [string, string, number])[]) {
  return `<nav class="subtabs" aria-label="${label}">${items.map(([id, text, count]) => `<button data-do="${action}" data-id="${id}" ${current === id ? 'aria-current="page"' : ''}>${text}${count ? ` <i>${count}</i>` : ''}</button>`).join('')}</nav>`;
}

function viewMine() {
  const user = state!.user;
  if (!user) return '<h2>Kelas saya</h2><p class="empty">Masuk dulu untuk melihat kelas yang kamu ikuti.</p>';
  const mineClasses = state!.classes.filter(c => myOrder(c.id));
  const joined = mineClasses.filter(c => !finished(c));
  // Riwayat hanya berisi kelas yang dibayar dan benar-benar berjalan, terbaru di atas.
  const past = mineClasses.filter(c => finished(c) && c.status === 'open' && myOrder(c.id)?.status === 'paid').reverse();
  const subtabs = [['ikuti', 'Saya ikuti', joined.length], ['riwayat', 'Riwayat', past.length], ['profil', 'Profil saya', 0]] as const;
  const nav = subnav('Kelas saya', 'mine', mine, subtabs);
  if (mine === 'profil') return nav + myCertificates() + profileForm();
  if (mine === 'riwayat') return `${nav}<h2>Kelas yang sudah selesai</h2>
    ${past.length ? `<div class="grid">${past.map(pastCard).join('')}</div>` : '<p class="empty">Belum ada. Kelas yang kamu ikuti pindah ke sini setelah selesai.</p>'}`;
  return `${nav}<h2>Kelas yang saya ikuti</h2>
    ${joined.length ? `<div class="grid">${joined.map(classCard).join('')}</div>` : '<p class="empty">Tidak ada kelas mendatang yang kamu ikuti. <button class="textlink" data-do="tab" data-id="jadwal">Lihat jadwal</button></p>'}`;
}

// Tab Mengajar: semua urusan pengajar dan Product Owner, terpisah dari kelas yang diikuti sebagai peserta.
const taught = () => state!.classes.filter(c => c.teacher_id === state!.user?.id);
const participants = (c: Class) => state!.orders.filter(o => o.class_id === c.id && o.status === 'paid');
const issued = (c: Class) => state!.certificates.filter(s => s.class_id === c.id).length;
// Sudah selesai dan ada pesertanya, tapi belum satu pun mendapat sertifikat.
const needsAttendance = (c: Class) => c.status === 'open' && finished(c) && participants(c).length > 0 && !issued(c);
const isTeacher = () => { const id = state!.user?.id; return !!id && (taught().length > 0 || state!.trainings.some(t => t.owner_id === id) || !!signatureOf(id)); };

function taughtRow(c: Class) {
  const t = training(c.training_id);
  const people = participants(c), certs = issued(c);
  const started = !upcoming(c), over = finished(c), open = c.status === 'open';
  const tag = c.status === 'cancelled' ? ['cancelled', 'Dibatalkan'] : c.status === 'pending' ? started ? ['cancelled', 'Tidak sempat disetujui'] : ['', 'Menunggu persetujuan admin']
    : over ? !people.length ? ['cancelled', 'Tanpa peserta'] : certs ? ['open', certs + ' sertifikat terbit'] : ['', 'Kehadiran belum dicatat'] : started ? ['open', 'Sedang berlangsung'] : null;
  const live = c.status !== 'cancelled' && !over && !(c.status === 'pending' && started);
  const list = `<ul class="people">${people.map(o => `<li>${face(o.buyer_name, o.buyer_avatar, 32)}<span>${esc(o.buyer_name)}<br><span class="muted">${esc(o.buyer_email)}</span>${whatsappLink(o.buyer_whatsapp)}</span></li>`).join('')}</ul>`;
  const expanded = opened.get(c.id) ?? (needsAttendance(c) || (open && started && !over));
  return `<article class="taught" style="--c:${accent(c.training_id)}">
    <div class="date"><b>${part(c.starts_at, { day: 'numeric' })}</b><span>${part(c.starts_at, { month: 'short' })}</span></div>
    <div class="what"><h3>${t ? pageLink(t) : ''}</h3>
      <p class="muted">${part(c.starts_at, { weekday: 'long' })}, ${part(c.starts_at, { hour: '2-digit', minute: '2-digit' })} WIB · ${t?.duration_minutes ?? 60} menit · ${people.length} dari ${c.capacity} peserta</p>
      ${tag ? `<span class="tag ${tag[0]}">${tag[1]}</span>` : ''}</div>
    ${live ? `<div class="row">${c.meeting_url ? `<a class="btn" href="${link(c.meeting_url)}" target="_blank" rel="noopener">${icon(videoIcon)}Ruang kelas</a>` : ''}<button class="textlink" data-do="cancel-class" data-id="${c.id}">Batalkan</button></div>` : ''}
    ${people.length ? `<details data-class="${c.id}" ${expanded ? 'open' : ''}><summary>${open && started ? 'Kehadiran dan sertifikat' : 'Lihat peserta'}</summary>${open && started ? attendance(c, people) : list}</details>` : ''}
  </article>`;
}

function viewTeaching() {
  const user = state!.user!;
  const all = taught();
  const lost = (c: Class) => c.status === 'cancelled' || (c.status === 'pending' && !upcoming(c));
  const next = all.filter(c => !lost(c) && !finished(c)).sort((x, y) => x.starts_at.localeCompare(y.starts_at));
  const latest = (list: Class[]) => list.sort((x, y) => y.starts_at.localeCompare(x.starts_at));
  const done = latest(all.filter(c => !lost(c) && finished(c)));
  const off = latest(all.filter(lost));
  const owned = state!.trainings.filter(t => t.owner_id === user.id);
  if ((teach === 'training' && !owned.length) || (teach === 'batal' && !off.length)) teach = 'mendatang';
  const nav = subnav('Mengajar', 'teach', teach, [['mendatang', 'Mendatang', next.length], ['selesai', 'Selesai', done.length], ...(off.length ? [['batal', 'Batal', off.length] as const] : []), ['baru', 'Buka kelas', 0], ...(owned.length ? [['training', 'Training saya', owned.length] as const] : []), ['ttd', 'Tanda tangan', 0]]);
  const rows = (list: Class[], empty: string) => list.length ? `<div class="taught-list">${list.map(taughtRow).join('')}</div>` : `<p class="empty">${empty}</p>`;
  if (teach === 'selesai') return `${nav}<h2>Kelas yang sudah selesai</h2>${rows(done, 'Belum ada. Kelasmu pindah ke sini setelah selesai, dan kehadirannya bisa dicatat di sini.')}`;
  if (teach === 'batal') return `${nav}<h2>Kelas yang batal</h2>${rows(off, '')}`;
  if (teach === 'training') return nav + viewOwned(owned);
  if (teach === 'ttd') return nav + signaturePanel();
  if (teach === 'baru') return nav + openClassForm();
  const waitingCount = done.filter(needsAttendance).length;
  return `${nav}<h2>Kelas mendatang</h2>
    ${waitingCount ? `<p class="todo">${waitingCount} kelas selesai belum dicatat kehadirannya, jadi pesertanya belum mendapat sertifikat. <button class="textlink" data-do="teach" data-id="selesai">Catat sekarang</button></p>` : ''}
    ${rows(next, 'Tidak ada kelas mendatang. <button class="textlink" data-do="teach" data-id="baru">Buka kelas</button>')}`;
}

function openClassForm() {
  const s = signatureOf(state!.user!.id);
  const published = state!.trainings.filter(t => t.is_published);
  if (!(s?.image || s?.draft)) return `<p class="empty">Kirim tanda tanganmu dulu. Setelah itu kamu bisa langsung mengajukan kelas.</p>${signaturePanel()}`;
  return `<h2>Buka kelas baru</h2>
    ${published.length ? `<form class="form panel" data-form="class">
      <label>Training<select name="training_id" required>${published.map(t => `<option value="${t.id}">${esc(t.title)} (${t.duration_minutes} menit, ${rupiah(priceNow(t))})</option>`).join('')}</select></label>
      <label>Waktu mulai (WIB)<input type="datetime-local" name="starts_at" required></label>
      <label>Kuota peserta<input type="number" name="capacity" min="1" value="20" required></label>
      <label>Tautan ruang online (Zoom, Google Meet)<input type="url" name="meeting_url" placeholder="https://" pattern="https://.*" required></label>
      <p class="muted">Kelas tampil di jadwal setelah disetujui admin. Tautan ruang hanya terlihat oleh peserta yang sudah membayar.</p>
      <button class="btn gold">Ajukan kelas</button>
    </form>` : '<p class="empty">Belum ada training yang bisa dibuka kelasnya. Admin perlu membuat training lebih dulu.</p>'}`;
}

// Yang masih perlu ditangani admin; kelas yang sudah lewat atau batal tidak dihitung.
function waiting() {
  return {
    pendingClasses: state!.classes.filter(c => c.status === 'pending' && upcoming(c)),
    pendingOrders: state!.orders.filter(o => { const c = state!.classes.find(c => c.id === o.class_id); return o.status === 'pending' && c?.status === 'open' && !finished(c); }),
  };
}

const pendingSignatures = () => state!.signatures.filter(s => s.draft);
const pendingReviews = () => state!.reviews.filter(r => r.status === 'pending');

// Formulir lengkap untuk admin; Product Owner hanya mendapat isian kontennya.
function trainingForm(t?: Training) {
  const admin = !!state!.user!.is_admin;
  return `<h2 id="form-training">${t ? 'Ubah training' : 'Buat training'}</h2>
    <form class="form panel" data-form="training" data-key="${t?.id ?? ''}">
      <label>Judul<input name="title" required maxlength="200" value="${esc(t?.title)}"></label>
      <div id="description-input"></div>
      <div id="banner-input"></div>
      <label>Durasi (menit)<input type="number" name="duration_minutes" min="1" required value="${t?.duration_minutes ?? 60}"></label>
      ${admin ? `<label>Harga (Rp)<input type="number" name="price_idr" min="1" required value="${t?.price_idr ?? 75000}"></label>
      <label>Harga diskon (Rp, opsional)<input type="number" name="sale_price_idr" min="1" value="${t?.sale_price_idr ?? ''}"></label>
      <label>Diskon berakhir (WIB, opsional)<input type="datetime-local" name="sale_ends_at" value="${t?.sale_ends_at ? new Date(new Date(t.sale_ends_at).getTime() + 7 * 3600_000).toISOString().slice(0, 16) : ''}"></label>
      <p class="muted">Selama diskon berlaku, harga normal tampil dicoret dan pesanan memakai harga diskon. Pasang harga dan waktu yang sama di produk Lynk.id (Flash Sale), karena Lynk.id yang menagih pembeli.</p>
      <label>Tautan checkout Lynk.id<input type="url" name="lynk_url" placeholder="https://lynk.id/.../checkout" value="${esc(t?.lynk_url)}"></label>
      <label>Judul produk di Lynk.id<input name="lynk_title" maxlength="200" value="${esc(t?.lynk_title)}"></label>
      <p class="muted">Pakai tautan halaman checkout produknya, karena kode pesanan dititipkan di sana. Harga di Lynk.id jangan lebih rendah dari harga yang berlaku di sini. Judul produk harus sama persis: judul dan email pembeli jadi cadangan kalau pembayaran datang tanpa kode pesanan.</p>
      <label>Product Owner<select name="owner_id" required>${state!.people.map(p => `<option value="${p.id}" ${p.id === (t?.owner_id ?? state!.user!.id) ? 'selected' : ''}>${esc(p.full_name)}</option>`).join('')}</select></label>
      <p class="muted">Product Owner bertanggung jawab atas isi training, dan bisa mengubah judul, deskripsi, durasi, dan bannernya. Namanya tampil di halaman training dan di sertifikat. Orangnya harus sudah pernah masuk ke situs ini.</p>
      <label class="check"><input type="checkbox" name="is_published" ${t?.is_published ? 'checked' : ''}> Tampilkan ke publik</label>` : ''}
      <div class="row"><button class="btn gold">${t ? 'Simpan perubahan' : 'Buat training'}</button>${t ? '<button type="button" class="btn ghost" data-do="edit" data-id="">Batal</button>' : ''}</div>
    </form>`;
}

function viewAdmin() {
  const t = editing ? training(editing) : undefined;
  const { pendingClasses, pendingOrders } = waiting();
  const describe = (classId: string) => { const c = state!.classes.find(c => c.id === classId); return c ? esc(training(c.training_id)?.title) + ', ' + when(c.starts_at) : ''; };
  const pendingSigns = pendingSignatures();
  // Pesanan lunas hilang dari daftar tunggu, jadi tampilkan di sini supaya admin tahu pembayarannya sudah dikenali.
  const paidClasses = state!.classes.filter(c => !finished(c)).sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    .map(c => ({ c, people: state!.orders.filter(o => o.class_id === c.id && o.status === 'paid') })).filter(({ people }) => people.length);
  return `${pendingSigns.length ? `<h2>Tanda tangan yang menunggu persetujuan</h2>
    <p class="muted">Periksa apakah tanda tangannya terbaca dan cocok dengan orangnya. Setelah disetujui, tanda tangan ini tercetak di sertifikat kelasnya.</p>
    <table>${pendingSigns.map(s => { const name = state!.people.find(p => p.id === s.user_id)?.full_name ?? ''; return `<tr>
      <td><b>${esc(name)}</b>${s.image ? '<br><span class="muted">Mengganti yang sudah disetujui</span>' : ''}</td><td>${signatureImage(s.draft, name)}</td>
      <td><div class="row"><button class="btn" data-do="approve-signature" data-id="${s.user_id}">Setujui</button><button class="btn ghost" data-do="reject-signature" data-id="${s.user_id}">Tolak</button></div></td>
    </tr>`; }).join('')}</table>` : ''}
    <h2>Kelas yang menunggu persetujuan</h2>
    ${pendingClasses.length ? `<table>${pendingClasses.map(c => `<tr>
      <td><div class="who">${face(c.teacher_name, c.teacher_avatar, 40)}<div><b>${esc(training(c.training_id)?.title)}</b><br><span class="muted">${when(c.starts_at)} · ${esc(c.teacher_name)} · kuota ${c.capacity}</span>${signatureOf(c.teacher_id)?.image ? '' : `<br><span class="tag">${signatureOf(c.teacher_id)?.draft ? 'Periksa tanda tangannya dulu' : 'Pengajar belum mengirim tanda tangan'}</span>`}</div></div></td>
      <td><div class="row"><button class="btn" data-do="approve" data-id="${c.id}" ${signatureOf(c.teacher_id)?.image ? '' : 'disabled'}>Setujui</button><button class="btn ghost" data-do="cancel-class" data-id="${c.id}">Tolak</button></div></td>
    </tr>`).join('')}</table>` : '<p class="empty">Tidak ada.</p>'}
    <h2>Peserta yang sudah lunas</h2>
    ${paidClasses.length ? `<table>${paidClasses.map(({ c, people }) => `<tr><th colspan="2">${describe(c.id)} · ${people.length} dari ${c.capacity} kursi${c.status === 'cancelled' ? ' · <span class="tag cancelled">Dibatalkan</span>' : ''}</th></tr>${people.map(o => `<tr>
      <td><div class="who">${face(o.buyer_name, o.buyer_avatar, 40)}<div><b>${esc(o.buyer_name)}</b> &lt;${esc(o.buyer_email)}&gt;<br><span class="muted">Lunas ${o.paid_at ? when(o.paid_at) : ''}</span>${whatsappLink(o.buyer_whatsapp)}</div></div></td>
      <td class="muted">${o.lynk_ref_id ? `Otomatis dari Lynk.id<br>TRX ID ${esc(o.lynk_ref_id)}` : 'Ditandai admin'}</td>
    </tr>`).join('')}`).join('')}</table>` : '<p class="empty">Belum ada untuk kelas mendatang.</p>'}
    <h2>Pesanan yang belum dibayar</h2>
    ${pendingOrders.length ? '<p class="muted">Pembayaran yang berhasil di Lynk.id melunasi pesanan secara otomatis. Kalau di Lynk.id statusnya EXPIRED atau Pending, uangnya belum masuk, jadi jangan ditandai lunas. Email di Lynk.id bisa berbeda dari email di sini, jadi cocokkan juga jam pesanannya.</p>' : ''}
    ${pendingOrders.length ? `<table>${pendingOrders.map(o => `<tr>
      <td><div class="who">${face(o.buyer_name, o.buyer_avatar, 40)}<div><b>${esc(o.buyer_name)}</b> &lt;${esc(o.buyer_email)}&gt;<br><span class="muted">Kelas: ${describe(o.class_id)} · ${rupiah(o.amount_idr)}<br>Dipesan: ${when(o.created_at)}</span>${whatsappLink(o.buyer_whatsapp)}</div></div></td>
      <td><button class="btn ghost" data-do="mark-paid" data-id="${o.id}">Tandai lunas</button></td>
    </tr>`).join('')}</table>` : '<p class="empty">Tidak ada.</p>'}
    ${pendingReviews().length ? `<h2>Testimoni yang menunggu persetujuan</h2>
    <table>${pendingReviews().map(r => { const s = state!.certificates.find(s => s.id === r.certificate_id); return `<tr>
      <td><b>${aboutLabel[r.about]}</b><br>“${esc(r.body)}”<br><span class="muted">${esc(s?.recipient_name)} · ${esc(s?.training_title)} · pengajar ${esc(s?.teacher_name)}</span></td>
      <td><div class="row"><button class="btn" data-do="approve-testimonial" data-id="${r.certificate_id}:${r.about}">Setujui</button><button class="btn ghost" data-do="reject-testimonial" data-id="${r.certificate_id}:${r.about}">Tolak</button></div></td>
    </tr>`; }).join('')}</table>` : ''}
    ${state!.events.length ? `<h2>Pembayaran Lynk.id yang belum cocok</h2>
    <p class="muted">Pembayaran sudah masuk, tetapi kami tidak menemukan pesanan yang cocok. Misalnya, pembeli membayar langsung dari halaman Lynk.id dengan email lain, harga produk di Lynk.id lebih rendah dari harga training, atau kelasnya sudah dibatalkan. Cari pesanannya di atas dan tandai lunas, lalu klik Sudah ditangani di sini.</p>
    <table>${state!.events.map(e => `<tr>
      <td><b>${esc(e.email)}</b><br><span class="muted">${esc(e.item_titles.join(', '))} · ${e.grand_total == null ? '' : rupiah(e.grand_total)} · ref ${esc(e.ref_id)}</span></td>
      <td class="muted">${when(e.created_at)}</td>
      <td><button class="btn ghost" data-do="resolve" data-id="${e.id}">Sudah ditangani</button></td>
    </tr>`).join('')}</table>` : ''}
    ${trainingForm(t)}
    <h2>Daftar training</h2>
    ${state!.trainings.length ? `<table><tr><th>Judul</th><th>Harga</th><th>Status</th><th></th></tr>${state!.trainings.map(t => `<tr>
      <td><div class="who" style="--c:${accent(t.id)}">${banner(t)}<div><b>${esc(t.title)}</b><br><span class="muted">${t.duration_minutes} menit · PO ${esc(state!.people.find(p => p.id === t.owner_id)?.full_name)}${t.lynk_url ? '' : ' · tautan Lynk.id belum diisi'}${t.banner_url ? '' : ' · banner belum diisi'}</span></div></div></td>
      <td>${rupiah(priceNow(t))}${onSale(t) ? `<br>${slashed(t)}` : ''}</td><td><span class="tag ${t.is_published ? 'open' : 'cancelled'}">${t.is_published ? 'Tampil' : 'Draf'}</span></td>
      <td><div class="row"><button class="btn ghost" data-do="edit" data-id="${t.id}">Ubah</button><button class="btn ghost" data-do="publish" data-id="${t.id}">${t.is_published ? 'Sembunyikan' : 'Tampilkan'}</button>${t.is_published ? `<a class="textlink" href="/kelas/${esc(t.slug)}/" target="_blank" rel="noopener">Lihat halaman</a>` : ''}</div></td>
    </tr>`).join('')}</table>` : '<p class="empty">Belum ada training.</p>'}`;
}

// Halaman digambar ulang utuh, jadi isian formulir yang belum dikirim disalin ke formulir barunya.
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const formKey = (form: HTMLFormElement) => form.dataset.form + ':' + (form.dataset.key ?? '');
const fields = (form: HTMLFormElement) => [...form.elements].filter((el): el is Field => 'name' in el && !!el.name && el.tagName !== 'BUTTON');
function draw(html: string) {
  const drafts = new Map([...root.querySelectorAll('form')].map(form => [formKey(form), fields(form)]));
  root.innerHTML = html;
  for (const form of root.querySelectorAll('form')) {
    const draft = drafts.get(formKey(form));
    for (const field of fields(form)) {
      const old = draft?.find(el => el.name === field.name);
      if (!old) continue;
      if (old instanceof HTMLSelectElement) { if (old.selectedIndex > 0) field.value = old.value; }
      else if (old.type === 'checkbox') { if ((old as HTMLInputElement).checked !== (old as HTMLInputElement).defaultChecked) (field as HTMLInputElement).checked = (old as HTMLInputElement).checked; }
      else if (old.value !== old.defaultValue) field.value = old.value;
    }
  }
}

function render() {
  if (!state) return;
  renderWhatsapp();
  if (paying) renderPay(); // lebih dulu: kalau pop-up tertutup, pesannya tampil di halaman
  const user = state.user;
  if (!['jadwal', 'saya', 'mengajar', 'admin', 'masuk'].includes(tab) || (tab === 'mengajar' && !user) || (tab === 'admin' && !user?.is_admin) || (tab === 'masuk' && user)) tab = 'jadwal';
  account.innerHTML = user
    ? `${face(user.full_name, user.avatar_url, 36)}<span>${esc(user.full_name)}${user.is_admin ? ' (admin)' : ''}</span><button class="btn ghost" data-do="logout">Keluar</button>`
    : `<button class="btn" data-do="login">Masuk dengan Google</button>`;
  const open = openClasses();
  if (day && !open.some(c => dayKey(c.starts_at) === day)) day = '';
  // Isi kalender diganti utuh, jadi fokus keyboard dikembalikan ke tombol yang sama.
  const focused = heroExtra.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : null;
  heroExtra.innerHTML = open.length ? calendar(open) : '';
  if (focused?.do) heroExtra.querySelector<HTMLElement>(`[data-do="${focused.do}"][data-id="${focused.id}"]`)?.focus();
  const { pendingClasses, pendingOrders } = waiting();
  const pendingCount = pendingClasses.length + pendingOrders.length + state.events.length + (user?.is_admin ? pendingReviews().length + pendingSignatures().length : 0);
  const unrecorded = taught().filter(needsAttendance).length;
  const tabs = [['jadwal', 'Jadwal'], ['saya', 'Kelas saya'], ...(isTeacher() || tab === 'mengajar' ? [['mengajar', 'Mengajar' + (unrecorded ? ` <i>${unrecorded}</i>` : '')]] : []), ...(user?.is_admin ? [['admin', 'Admin' + (pendingCount ? ` <i>${pendingCount}</i>` : '')]] : [])];
  const login = !state.local ? `<h2>Masuk</h2><p class="muted">Pakai akun Google-mu untuk mendaftar atau membuka kelas.</p><button class="btn gold" data-do="login">Masuk dengan Google</button>` : `<h2>Masuk</h2>
    <p class="muted">Backend lokal belum tersambung ke Google. Untuk sementara, masuk dengan email apa saja; pengguna pertama otomatis menjadi admin.</p>
    <form class="form panel" data-form="login">
      <label>Email<input type="email" name="email" required autocomplete="email"></label>
      <label>Nama<input name="name" maxlength="100" autocomplete="name"></label>
      <button class="btn gold">Masuk</button>
    </form>`;
  draw(`<nav class="tabs">${tabs.map(([id, label]) => `<button data-do="tab" data-id="${id}" ${tab === id ? 'aria-current="page"' : ''}>${label}</button>`).join('')}</nav>
    ${notice && !paying ? `<p class="notice ${notice.bad ? 'bad' : ''}" role="status">${esc(notice.text)}</p>` : ''}
    ${tab === 'masuk' && !user ? login : tab === 'admin' ? viewAdmin() : tab === 'mengajar' ? viewTeaching() : tab === 'saya' ? viewMine() : viewSchedule()}`);
  const slot = document.getElementById('banner-input');
  const key = editing ?? '';
  if (!slot) bannerInput = null;
  else if (bannerInput?.key !== key) bannerInput = bannerField(key, training(key)?.banner_url ?? null);
  if (slot) slot.append(bannerInput!.element);
  const about = document.getElementById('description-input');
  if (!about || descriptionInput?.key !== key) { descriptionInput?.destroy(); descriptionInput = null; }
  if (about) descriptionInput ??= richField(key, 'Deskripsi', training(key)?.description ?? '');
  if (about) about.append(descriptionInput!.element);
  document.getElementById('signature-input')?.append((signatureInput ??= signatureField()).element);
}

async function refresh() {
  state = await backend.getState();
  render();
}

async function act(work: () => Promise<unknown>, done?: string, form?: HTMLFormElement) {
  if (busy) return;
  busy = true;
  try {
    const result = await work();
    form?.reset(); // sudah terkirim, isiannya tidak perlu dipertahankan
    notice = done ? { text: done } : result && typeof result === 'object' && 'text' in result ? result as typeof notice : null;
    await refresh();
    return result;
  } catch (error) {
    notice = { text: (error as Error).message, bad: true };
    if (state) render(); else root.innerHTML = `<p class="notice bad">${esc(notice.text)}</p>`;
  } finally {
    busy = false;
  }
}

// Klik pada summary, bukan peristiwa toggle: toggle juga muncul saat halaman digambar ulang.
root.addEventListener('click', event => {
  const row = (event.target as HTMLElement).closest('summary')?.closest<HTMLDetailsElement>('details[data-class]');
  if (row) opened.set(row.dataset.class!, !row.open);
});
document.addEventListener('click', event => {
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-do]');
  if (!target) return;
  const id = target.dataset.id ?? '';
  switch (target.dataset.do) {
    case 'tab': tab = id; history.replaceState(null, '', '#' + id); notice = null; render(); break;
    case 'filter': filter = id; day = ''; render(); break;
    case 'month': {
      const [year, m] = month.split('-').map(Number);
      month = new Date(Date.UTC(year, m - 1 + Number(id), 1)).toISOString().slice(0, 7);
      render(); break;
    }
    case 'day':
      day = day === id ? '' : id; filter = ''; notice = null;
      if (tab !== 'jadwal') { tab = 'jadwal'; history.replaceState(null, '', '#jadwal'); }
      render(); break;
    case 'goto':
      if (tab !== 'jadwal') { tab = 'jadwal'; history.replaceState(null, '', '#jadwal'); render(); }
      document.getElementById('kelas-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); break;
    case 'again': tab = 'jadwal'; filter = id; day = ''; notice = null; history.replaceState(null, '', '#jadwal'); render(); document.querySelector('.chips')?.scrollIntoView({ behavior: 'smooth' }); break;
    case 'mine': mine = id as typeof mine; notice = null; render(); break;
    case 'teach': teach = id as typeof teach; notice = null; render(); break;
    case 'profile': showProfile(id); break;
    case 'close-profile': dialog.close(); break;
    case 'open-class':
      if (!state?.user) { tab = 'masuk'; notice = { text: 'Masuk dulu untuk membuka kelas.' }; render(); break; }
      tab = 'mengajar'; teach = 'baru'; history.replaceState(null, '', '#mengajar'); notice = null; render(); document.querySelector('.tabs')?.scrollIntoView({ behavior: 'smooth' }); break;
    case 'login':
      if (state?.local === false) act(backend.loginGoogle);
      else { tab = 'masuk'; history.replaceState(null, '', '#masuk'); notice = null; render(); }
      break;
    case 'refresh': act(async () => {
      const paid = (await backend.getState()).orders.find(o => o.id === id)?.status === 'paid';
      return { text: paid ? 'Pembayaran sudah kami terima. Kamu sudah terdaftar.' : 'Pembayaran belum kami terima. Tunggu sebentar, lalu cek lagi.' };
    }); break;
    case 'resolve': act(() => backend.resolveEvent(id), 'Pembayaran ditandai sudah ditangani.'); break;
    case 'logout': act(async () => { await backend.logout(); signatureInput = null; resigning = false; mine = 'ikuti'; teach = 'mendatang'; opened.clear(); editing = null; filter = ''; day = ''; }); break;
    case 'buy':
      if (!state?.user) { wantToBuy(id, true); tab = 'masuk'; notice = { text: 'Masuk dulu untuk mendaftar kelas.' }; render(); break; }
      act(async () => { await backend.buy(id); paying = id; }); break;
    case 'pay': paying = id; notice = null; render(); break;
    case 'close-pay': payDialog.close(); break;
    case 'cancel-order': act(() => backend.cancelOrder(id), 'Pesanan dibatalkan.'); break;
    case 'simulate': act(async () => {
      const result = await backend.simulatePayment(id);
      return result.matched?.length ? { text: 'Pembayaran simulasi diterima. Kamu sudah terdaftar.' } : { text: 'Pembayaran simulasi masuk, tetapi tidak cocok dengan pesanan. Periksa apakah kelasnya masih dibuka.', bad: true };
    }); break;
    case 'cancel-class': if (confirm('Batalkan kelas ini?')) act(() => backend.setClassStatus(id, 'cancelled'), 'Kelas dibatalkan.'); break;
    case 'approve': act(() => backend.setClassStatus(id, 'open'), 'Kelas dibuka.'); break;
    case 'mark-paid': act(() => backend.markPaid(id), 'Pesanan ditandai lunas.'); break;
    case 'edit': editing = id || null; render(); if (editing) document.getElementById('form-training')?.scrollIntoView({ behavior: 'smooth' }); break;
    case 'check-all': target.closest('form')?.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(box => { box.checked = true; }); break;
    case 'hide-cert': act(() => backend.hideCertificate(id, true), 'Sertifikat disembunyikan dari profil publikmu.'); break;
    case 'show-cert': act(() => backend.hideCertificate(id, false), 'Sertifikat tampil di profil publikmu.'); break;
    case 'resign': resigning = true; signatureInput = null; notice = null; render(); break;
    case 'keep-signature': resigning = false; signatureInput = null; notice = null; render(); break;
    case 'approve-signature': case 'reject-signature': {
      const s = signatureOf(id), approve = target.dataset.do === 'approve-signature';
      if (s) act(() => backend.reviewSignature(id, s.submitted_at, approve), approve ? 'Tanda tangan disetujui.' : 'Tanda tangan ditolak. Pemiliknya bisa mengirim lagi.');
      break;
    }
    case 'approve-testimonial': act(() => backend.setTestimonialStatus(...testimonialKey(id), 'approved'), 'Testimoni tampil di situs.'); break;
    case 'reject-testimonial': act(() => backend.setTestimonialStatus(...testimonialKey(id), 'rejected'), 'Testimoni tidak ditampilkan.'); break;
    case 'delete-testimonial': if (confirm('Hapus testimoni ini?')) act(() => backend.saveTestimonial(...testimonialKey(id), ''), 'Testimoni dihapus.', target.closest('form') ?? undefined); break;
    case 'publish': act(() => backend.updateTraining(id, { is_published: !training(id)?.is_published })); break;
  }
});

document.addEventListener('submit', event => {
  const form = event.target as HTMLFormElement;
  if (!form.dataset.form) return;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
  if (form.dataset.form === 'whatsapp') {
    const first = needsWhatsapp();
    act(async () => { await backend.saveWhatsapp(normalizeWhatsapp(values.whatsapp)); }, 'Nomor WhatsApp disimpan.', form)
      .then(() => { if (first && !needsWhatsapp()) resumePurchase(); }); // lanjutkan pembelian yang tertunda
  } else if (form.dataset.form === 'profile') {
    act(() => backend.updateProfile(values), 'Profil disimpan.', form);
  } else if (form.dataset.form === 'attendance') {
    const rows = [...form.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].map(box => {
      const user_id = box.name.slice('hadir:'.length);
      return { user_id, attended: box.checked, comment: values['komentar:' + user_id] ?? '' };
    });
    const classId = form.dataset.key!;
    const revoked = rows.filter(r => !r.attended && state!.certificates.some(s => s.class_id === classId && s.user_id === r.user_id)).length;
    if (revoked && !confirm(`${revoked} sertifikat akan dibatalkan dan tautannya tidak berlaku lagi. Lanjutkan?`)) return;
    opened.set(classId, true); // tautan sertifikatnya langsung terlihat
    act(() => backend.saveAttendance(classId, rows), 'Kehadiran disimpan.', form);
  } else if (form.dataset.form === 'testimonial') {
    act(() => backend.saveTestimonial(...testimonialKey(form.dataset.key!), values.body), 'Terima kasih. Testimonimu tampil setelah disetujui admin.', form);
  } else if (form.dataset.form === 'signature') {
    act(async () => { await backend.submitSignature(signatureInput!.value()); signatureInput = null; resigning = false; }, 'Tanda tangan dikirim. Admin akan memeriksanya.');
  } else if (form.dataset.form === 'login') {
    act(() => backend.login(values.email, values.name)).then(() => { if (state?.user) { tab = 'jadwal'; history.replaceState(null, '', '#jadwal'); render(); resumePurchase(); } });
  } else if (form.dataset.form === 'class') {
    // Isian datetime-local dibaca sebagai WIB, di mana pun perangkat penggunanya berada.
    act(async () => { await backend.createClass({ ...values, capacity: Number(values.capacity), starts_at: new Date(values.starts_at + ':00+07:00').toISOString() }); teach = 'mendatang'; }, 'Kelas diajukan. Menunggu persetujuan admin.', form);
  } else if (form.dataset.form === 'training') {
    const input: Record<string, unknown> = { ...values, duration_minutes: Number(values.duration_minutes), ...(state?.user?.is_admin ? {
      price_idr: Number(values.price_idr), is_published: 'is_published' in values,
      sale_price_idr: values.sale_price_idr ? Number(values.sale_price_idr) : null,
      sale_ends_at: values.sale_price_idr && values.sale_ends_at ? new Date(values.sale_ends_at + ':00+07:00').toISOString() : null,
    } : {}) };
    const id = editing;
    act(async () => {
      if (input.sale_price_idr && Number(input.sale_price_idr) >= Number(input.price_idr)) throw new Error('Harga diskon harus lebih rendah dari harga normal.');
      const image = await bannerInput?.value();
      const old = id ? training(id) : undefined;
      const uploaded: string[] = [];
      const upload = async (blob: Blob) => { const url = await backend.uploadBanner(blob); uploaded.push(url); return url; };
      try {
        if (image !== undefined) input.banner_url = image && await upload(image);
        input.description = await descriptionInput!.value(upload);
        await (id ? backend.updateTraining(id, input) : backend.createTraining(input));
      } catch (error) {
        for (const url of uploaded) await backend.removeBanner(url);
        throw error;
      }
      // Gambar yang sudah tidak dipakai dihapus, kecuali training lain masih memakainya.
      const now = String(input.banner_url ?? '') + input.description, others = state!.trainings.filter(t => t.id !== id).map(t => t.banner_url + t.description).join();
      const unused = [...(image !== undefined && old?.banner_url ? [old.banner_url] : []), ...(old?.description.match(/https:[^"\s]+\/public\/banners\/[\w.-]+/g) ?? [])];
      for (const url of new Set(unused)) if (!now.includes(url) && !others.includes(url) && (image !== undefined || url !== old?.banner_url)) await backend.removeBanner(url);
      editing = null;
      bannerInput = null;
      descriptionInput?.destroy(); descriptionInput = null;
    }, id ? 'Training diperbarui.' : 'Training dibuat.', form);
  }
});

// Esc tidak menutupnya selama nomornya belum diisi.
whatsappDialog.addEventListener('cancel', event => event.preventDefault());
whatsappDialog.addEventListener('close', () => { if (needsWhatsapp()) renderWhatsapp(); });
// Klik di luar kotak profil menutupnya.
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
payDialog.addEventListener('click', event => { if (event.target === payDialog) payDialog.close(); });
// Ditutup pengguna (tombol, Esc, klik di luar): pesanannya tetap ada dan bisa dilanjutkan dari kartu.
payDialog.addEventListener('close', () => {
  if (!paying) return;
  const id = paying;
  paying = null; notice = null;
  render();
  document.querySelector<HTMLElement>(`[data-do="pay"][data-id="${id}"]`)?.focus();
});

const target = /^#kelas-/.test(location.hash) ? location.hash.slice(1) : null; // tautan ke satu kelas, dari beranda
act(async () => {}).then(() => { if (target) document.getElementById(target)?.scrollIntoView({ block: 'center' }); resumePurchase(); });

// Melanjutkan pembelian dari halaman training, atau yang tertunda karena harus masuk dulu.
function resumePurchase() {
  const w = wish();
  if (!w || !state) return;
  if (!state.user) {
    if (w.asked) return forgetWish(); // sudah pernah diminta masuk dan kembali tanpa masuk
    wantToBuy(w.id, true);
    if (!state.local) { act(backend.loginGoogle); return; }
    tab = 'masuk'; notice = { text: 'Masuk dulu untuk mendaftar kelas.' }; render();
    return;
  }
  if (needsWhatsapp()) return; // dilanjutkan setelah nomornya disimpan
  forgetWish();
  const order = myOrder(w.id);
  if (order?.status === 'paid') return;
  if (order) { paying = w.id; notice = null; render(); }
  else act(async () => { await backend.buy(w.id); paying = w.id; });
}
