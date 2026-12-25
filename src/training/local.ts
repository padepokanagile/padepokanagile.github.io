// Backend lokal (server/local.mjs), dipakai selama PUBLIC_SUPABASE_URL belum diisi.
import type { About, Attendance, Class, Review, State } from './types';

const API = (import.meta.env.PUBLIC_API_URL ?? 'http://localhost:8787').replace(/\/$/, '');
const TOKEN_KEY = 'padepokan-token';

async function call<T = { ok: true }>(method: string, path: string, body?: unknown): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  let response: Response;
  try {
    response = await fetch(API + path, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Backend tidak bisa dihubungi. Jalankan "npm run api" lebih dulu.');
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? 'Permintaan gagal.');
  return result;
}

export const getState = () => call<State>('GET', '/state');
export async function login(email: string, name: string) {
  const { token } = await call<{ token: string }>('POST', '/auth/dev-login', { email, name });
  localStorage.setItem(TOKEN_KEY, token);
}
export const loginGoogle = async () => { throw new Error('Google login hanya tersedia dengan Supabase.'); };
export async function logout() {
  await call('POST', '/auth/logout').catch(() => {});
  localStorage.removeItem(TOKEN_KEY);
}
export const updateProfile = (input: Record<string, unknown>) => call('PATCH', '/me', input);
export const saveWhatsapp = (whatsapp: string) => call('PATCH', '/me/whatsapp', { whatsapp });
export const createTraining = (input: Record<string, unknown>) => call('POST', '/trainings', input);
export const updateTraining = (id: string, input: Record<string, unknown>) => call('PATCH', '/trainings/' + id, input);
export const createClass = (input: Record<string, unknown>) => call('POST', '/classes', input);
export const setClassStatus = (id: string, status: Class['status']) => call('PATCH', '/classes/' + id, { status });
export const buy = (classId: string) => call('POST', '/orders', { class_id: classId });
export const cancelOrder = (id: string) => call('DELETE', '/orders/' + id);
export const saveAttendance = (classId: string, rows: Attendance[]) => call('POST', '/classes/' + classId + '/attendance', { rows });
export const hideCertificate = (id: string, hidden: boolean) => call('PATCH', '/certificates/' + id, { is_hidden: hidden });
export const saveTestimonial = (certificateId: string, about: About, body: string) => call('POST', '/certificates/' + certificateId + '/testimonial', { about, body });
export const setTestimonialStatus = (certificateId: string, about: About, status: Review['status']) => call('PATCH', '/testimonials/' + certificateId, { about, status });
export const submitSignature = (image: string) => call('POST', '/signature', { image });
export const reviewSignature = (userId: string, submittedAt: string, approve: boolean) => call('PATCH', '/signatures/' + userId, { submitted_at: submittedAt, approve });
export const resolveEvent = (id: string) => call('POST', '/events/' + id + '/resolve');
export const markPaid = (id: string) => call('POST', '/orders/' + id + '/paid');
export const simulatePayment = (id: string) => call<{ matched?: string[] }>('POST', '/orders/' + id + '/simulate-payment', {});
// Di lokal tidak ada penyimpanan berkas: gambarnya ikut tersimpan di database.
export const uploadBanner = (image: Blob) => new Promise<string>((done, failed) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result));
  reader.onerror = () => failed(new Error('Gambar banner gagal dibaca.'));
  reader.readAsDataURL(image);
});
export const removeBanner = async (_url: string) => {};
