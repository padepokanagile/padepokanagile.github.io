// Halaman publik (sertifikat dan profil): baca satu data lewat id di alamatnya, tanpa masuk dan tanpa supabase-js.
import type { PublicCertificate, PublicProfile, Testimonial } from './types';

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

export const getTestimonials = async () => await read<Testimonial[]>('get_testimonials', '/testimonials') ?? [];

export const pageId = () => new URLSearchParams(location.search).get('id') ?? '';
export const longDate = (iso: string) => new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date(iso));
export const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
