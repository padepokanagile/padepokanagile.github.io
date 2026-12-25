// Backend Supabase. Aturan aksesnya ada di supabase/migrations; berkas ini hanya memanggilnya.
import { createClient } from '@supabase/supabase-js';
import type { About, Attendance, Class, Review, State } from './types';

const db = createClient(import.meta.env.PUBLIC_SUPABASE_URL || 'http://localhost', import.meta.env.PUBLIC_SUPABASE_KEY || '-', { auth: { flowType: 'pkce' } });

interface Failure { code?: string; message: string }
function explain(error: Failure) {
  if (error.code === 'P0001') return error.message; // pesan dari fungsi database kita sendiri
  if (error.code === '42501') return 'Kamu tidak diizinkan melakukan ini.';
  if (error.code === '23505') return 'Judul produk Lynk.id itu sudah dipakai training lain.';
  if (error.code === '23514') return 'Ada isian yang tidak valid. Periksa angka dan tautannya (harus diawali https://).';
  if (/fetch/i.test(error.message)) return 'Server tidak bisa dihubungi. Periksa koneksimu, lalu coba lagi.';
  return 'Permintaan gagal. Coba lagi sebentar lagi.';
}
async function need<T>(query: PromiseLike<{ data: T; error: Failure | null }>): Promise<NonNullable<T>> {
  const { data, error } = await query;
  if (error) { console.error(error); throw new Error(explain(error)); }
  return data as NonNullable<T>;
}
// Baris yang ditolak aturan akses tidak menghasilkan galat, hanya nol baris.
async function changed(query: PromiseLike<{ data: unknown[] | null; error: Failure | null }>) {
  if (!(await need(query)).length) throw new Error('Data tidak ditemukan atau kamu tidak diizinkan mengubahnya.');
}
const blank = (value: unknown) => String(value ?? '').trim() || null;

export async function getState(): Promise<State> {
  const { data: { session } } = await db.auth.getSession();
  const uid = session?.user.id;
  const [profile, trainings, classes, counts, rooms, orders, certificates, testimonials, reviews, signatures, contacts] = await Promise.all([
    uid ? need(db.from('profiles').select('id, full_name, is_admin, avatar_url, headline, bio, linkedin_url').eq('id', uid).single()) : null,
    need(db.from('trainings').select('*').order('title')),
    need(db.from('classes').select('*, teacher:profiles!teacher_id(full_name, avatar_url, headline, bio, linkedin_url)').order('starts_at')),
    need(db.rpc('class_paid_counts')),
    uid ? need(db.from('class_private').select('class_id, meeting_url')) : [],
    uid ? need(db.from('orders').select('*, buyer:profiles!buyer_id(full_name, avatar_url)').order('created_at', { ascending: false })) : [],
    uid ? need(db.from('certificates').select('*').order('held_at', { ascending: false })) : [],
    need(db.rpc('get_testimonials')),
    uid ? need(db.from('testimonials').select('certificate_id, about, body, status').order('updated_at')) : [],
    uid ? need(db.from('signatures').select('*').order('submitted_at')) : [],
    uid ? need(db.from('contacts').select('user_id, whatsapp')) : [], // aturan aksesnya membatasi nomor siapa saja yang ikut
  ]);
  const events = profile?.is_admin
    ? await need(db.from('payment_events').select('id, email, item_titles, grand_total, ref_id, created_at').is('matched_order_id', null).is('resolved_at', null).order('created_at', { ascending: false }))
    : [];
  // Calon Product Owner, untuk pilihan di formulir training.
  const people = profile?.is_admin ? await need(db.from('profiles').select('id, full_name').order('full_name')) : [];
  const paid = new Map((counts as any[]).map(row => [row.class_id, Number(row.paid)]));
  const whatsapp = new Map((contacts as any[]).map(row => [row.user_id, row.whatsapp]));
  const room = new Map((rooms as any[]).map(row => [row.class_id, row.meeting_url]));
  return {
    user: profile ? { ...(profile as any), email: session!.user.email ?? '', whatsapp: whatsapp.get(uid) ?? null } : null,
    trainings: trainings as any[],
    classes: (classes as any[]).map(({ teacher, ...c }) => ({
      ...c, teacher_name: teacher.full_name, teacher_avatar: teacher.avatar_url, teacher_headline: teacher.headline,
      teacher_bio: teacher.bio, teacher_linkedin: teacher.linkedin_url, meeting_url: room.get(c.id) ?? null, paid: paid.get(c.id) ?? 0,
    })),
    orders: (orders as any[]).map(({ buyer, ...o }) => ({ ...o, buyer_name: buyer.full_name, buyer_avatar: buyer.avatar_url, buyer_whatsapp: whatsapp.get(o.buyer_id) ?? null })),
    certificates: certificates as any[],
    testimonials: testimonials as any[],
    reviews: reviews as any[],
    signatures: signatures as any[],
    events: events as any[],
    people: people as any[],
    local: false,
  };
}

export async function loginGoogle() {
  const { error } = await db.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + '/kelas/' } });
  if (error) throw new Error('Google login gagal dibuka. Coba lagi.');
  // Browser sedang pindah ke Google. Tahan dulu: memuat ulang data sekarang akan terputus dan memunculkan pesan galat palsu.
  // Lanjut kalau 10 detik kemudian masih di sini, atau kalau pengguna kembali dengan tombol Back.
  await new Promise<void>(resolve => {
    setTimeout(resolve, 10_000);
    addEventListener('pageshow', () => resolve(), { once: true });
  });
}
export const login = async (_email: string, _name: string) => loginGoogle();
export async function logout() { await db.auth.signOut({ scope: 'local' }); }

export async function updateProfile(input: Record<string, unknown>) {
  const { data: { session } } = await db.auth.getSession();
  const name = blank(input.full_name);
  if (!name) throw new Error('Nama wajib diisi.');
  await changed(db.from('profiles').update({ full_name: name, headline: blank(input.headline), bio: blank(input.bio), linkedin_url: blank(input.linkedin_url) }).eq('id', session?.user.id ?? '').select('id'));
}

export async function saveWhatsapp(whatsapp: string) {
  const { data: { session } } = await db.auth.getSession();
  await changed(db.from('contacts').upsert({ user_id: session?.user.id ?? '', whatsapp, updated_at: new Date().toISOString() }).select('user_id'));
}

const trainingRow = (input: Record<string, unknown>) => {
  const row = { ...input };
  for (const key of ['lynk_url', 'lynk_title', 'banner_url']) if (key in row) row[key] = blank(row[key]);
  return row;
};
export const createTraining = async (input: Record<string, unknown>) => { await need(db.from('trainings').insert(trainingRow(input))); };
export const updateTraining = (id: string, input: Record<string, unknown>) => changed(db.from('trainings').update(trainingRow(input)).eq('id', id).select('id'));

export async function createClass(input: Record<string, unknown>) {
  if (new Date(String(input.starts_at)) <= new Date()) throw new Error('Waktu mulai harus di masa depan.');
  await need(db.rpc('create_class', { p_training: input.training_id, p_starts_at: input.starts_at, p_capacity: input.capacity, p_meeting_url: input.meeting_url }));
}
export const setClassStatus = (id: string, status: Class['status']) => changed(db.from('classes').update({ status }).eq('id', id).select('id'));

export async function buy(classId: string) {
  const { error } = await db.from('orders').insert({ class_id: classId });
  if (error && error.code !== '23505') throw new Error(explain(error)); // 23505: sudah pernah memesan
}
export const cancelOrder = (id: string) => changed(db.from('orders').delete().eq('id', id).select('id'));
export const markPaid = (id: string) => changed(db.from('orders').update({ status: 'paid', paid_at: new Date().toISOString() }).eq('id', id).select('id'));
export const saveAttendance = async (classId: string, rows: Attendance[]) => { await need(db.rpc('save_attendance', { p_class: classId, p_rows: rows }).then(({ error }) => ({ data: true, error }))); };
export const hideCertificate = (id: string, hidden: boolean) => changed(db.from('certificates').update({ is_hidden: hidden }).eq('id', id).select('id'));
export const saveTestimonial = async (certificateId: string, about: About, body: string) => { await need(db.rpc('save_testimonial', { p_certificate: certificateId, p_body: body, p_about: about }).then(({ error }) => ({ data: true, error }))); };
export const setTestimonialStatus = (certificateId: string, about: About, status: Review['status']) => changed(db.from('testimonials').update({ status }).eq('certificate_id', certificateId).eq('about', about).select('certificate_id'));
export const submitSignature = async (image: string) => { await need(db.rpc('submit_signature', { p_image: image }).then(({ error }) => ({ data: true, error }))); };
export const reviewSignature = async (userId: string, submittedAt: string, approve: boolean) => { await need(db.rpc('review_signature', { p_user: userId, p_submitted_at: submittedAt, p_approve: approve }).then(({ error }) => ({ data: true, error }))); };
export const resolveEvent = (id: string) => changed(db.from('payment_events').update({ resolved_at: new Date().toISOString() }).eq('id', id).select('id'));
export const simulatePayment = async (_id: string): Promise<{ matched?: string[] }> => { throw new Error('Simulasi hanya ada di backend lokal.'); };

// Banner disimpan di bucket publik "banners"; hanya admin yang boleh mengunggah dan menghapus.
export async function uploadBanner(image: Blob): Promise<string> {
  const bucket = db.storage.from('banners');
  const { data, error } = await bucket.upload(crypto.randomUUID() + '.jpg', image, { contentType: 'image/jpeg', cacheControl: '31536000' });
  if (error) { console.error(error); throw new Error('Gambar banner gagal diunggah. Coba lagi sebentar lagi.'); }
  return bucket.getPublicUrl(data.path).data.publicUrl;
}
// Berkas yang tertinggal tidak mengganggu, jadi kegagalan di sini hanya dicatat.
export async function removeBanner(url: string) {
  const name = url.split('/storage/v1/object/public/banners/')[1];
  if (!name) return;
  const { error } = await db.storage.from('banners').remove([name]);
  if (error) console.error(error);
}
