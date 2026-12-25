// Halaman publik (sertifikat dan profil): baca satu data lewat id di alamatnya, tanpa masuk dan tanpa supabase-js.
import { registrationCutoff } from './late';
import type { About, PublicCertificate, PublicProfile, Testimonial, TrainingPage } from './types';

const { PUBLIC_SUPABASE_URL: url, PUBLIC_SUPABASE_KEY: key, PUBLIC_API_URL: api } = import.meta.env;

async function read<T>(rpc: string, path: string, id?: string): Promise<T | null> {
  if (id !== undefined && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const response = url
    ? await fetch(url + '/rest/v1/rpc/' + rpc, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify(id === undefined ? {} : { p_id: id }) })
    : await fetch((api ?? 'http://localhost:8787').replace(/\/$/, '') + path + (id ?? ''));
  if (!response.ok) throw new Error(rpc + ': ' + response.status);
  return response.json();
}
export const getCertificate = (id: string) => read<PublicCertificate>('get_certificate', '/certificates/', id);
export const getProfile = (id: string) => read<PublicProfile>('get_profile', '/profiles/', id);

// Tentang kelas: tampil di beranda dan halaman kelas. Tentang pengajar: tampil di profil pengajarnya.
export const getTestimonials = async (about: About) => (await read<Testimonial[]>('get_testimonials', '/testimonials') ?? []).filter(q => q.about === about);

const local = (api ?? 'http://localhost:8787').replace(/\/$/, '');
const fields = 'id,slug,title,description,duration_minutes,price_idr,sale_price_idr,sale_ends_at,banner_url,owner_id,owner:profiles!owner_id(full_name,avatar_url,headline)';
async function json(address: string, init: RequestInit = {}) {
  const response = await fetch(address, { ...init, headers: url ? { apikey: key, ...init.headers } : init.headers });
  if (!response.ok) throw new Error(address + ': ' + response.status);
  return response.json();
}
// Dipakai saat build, untuk membuat satu halaman per training.
export const publishedTrainings = (): Promise<Omit<TrainingPage, 'classes'>[]> =>
  url ? json(url + '/rest/v1/trainings?is_published=eq.true&select=' + fields) : api ? json(local + '/trainings') : Promise.resolve([]);

export async function getTraining(slug: string): Promise<TrainingPage | null> {
  if (!url) return json(local + '/trainings/' + encodeURIComponent(slug));
  const query = new URLSearchParams({
    select: fields + ',classes(id,starts_at,capacity,teacher_id,teacher:profiles!teacher_id(full_name,avatar_url,headline))',
    slug: 'eq.' + slug, is_published: 'eq.true', 'classes.status': 'eq.open', 'classes.starts_at': 'gt.' + registrationCutoff(), 'classes.order': 'starts_at',
  });
  const [[training], counts] = await Promise.all([
    json(url + '/rest/v1/trainings?' + query),
    json(url + '/rest/v1/rpc/class_paid_counts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
  ]);
  if (!training) return null;
  const paid = new Map(counts.map((row: { class_id: string; paid: number }) => [row.class_id, Number(row.paid)]));
  return { ...training, classes: training.classes.map((c: { id: string }) => ({ ...c, paid: paid.get(c.id) ?? 0 })) };
}

// Bentuk sekarang /sertifikat/#<id>. Tautan lama (?id=) sudah tersebar, juga di QR dan PDF, jadi tetap dibaca lalu dirapikan.
export function pageId() {
  const old = new URLSearchParams(location.search).get('id');
  if (!location.hash && old) history.replaceState(null, '', location.pathname + '#' + encodeURIComponent(old));
  return location.hash.slice(1);
}
// Mengganti bagian setelah # tidak memuat ulang halaman dengan sendirinya.
export const reloadOnNewId = () => window.addEventListener('hashchange', () => location.reload());
export const longDate = (iso: string) => new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date(iso));
export const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
