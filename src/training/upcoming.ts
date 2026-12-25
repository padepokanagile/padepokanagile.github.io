// Kelas terdekat dan testimoni untuk beranda. Sengaja memakai fetch biasa, supaya beranda tidak ikut memuat supabase-js.
import { registrationCutoff } from './late';
import { onSale, priceNow, rupiah } from './price';
import { getTestimonials } from './public';
import type { State, Training } from './types';

interface Upcoming { id: string; starts_at: string; training: Pick<Training, 'title' | 'duration_minutes' | 'price_idr' | 'sale_price_idr' | 'sale_ends_at' | 'banner_url'>; teacher: { full_name: string; avatar_url: string | null } }
const LIMIT = 3;
const { PUBLIC_SUPABASE_URL: url, PUBLIC_SUPABASE_KEY: key, PUBLIC_API_URL: api } = import.meta.env;

async function load(): Promise<Upcoming[]> {
  const cutoff = registrationCutoff();
  if (url) {
    const query = new URLSearchParams({
      select: 'id,starts_at,training:trainings!inner(title,duration_minutes,price_idr,sale_price_idr,sale_ends_at,banner_url),teacher:profiles!teacher_id(full_name,avatar_url)',
      status: 'eq.open', starts_at: 'gt.' + cutoff, 'training.is_published': 'eq.true', order: 'starts_at', limit: String(LIMIT),
    });
    const response = await fetch(url + '/rest/v1/classes?' + query, { headers: { apikey: key } });
    if (!response.ok) throw new Error('Jadwal gagal dimuat: ' + response.status);
    return response.json();
  }
  const response = await fetch((api ?? 'http://localhost:8787').replace(/\/$/, '') + '/state');
  if (!response.ok) throw new Error('Jadwal gagal dimuat: ' + response.status);
  const state: State = await response.json();
  return state.classes.filter(c => c.status === 'open' && c.starts_at > cutoff).flatMap(c => {
    const training = state.trainings.find(t => t.id === c.training_id && t.is_published);
    return training ? [{ id: c.id, starts_at: c.starts_at, training, teacher: { full_name: c.teacher_name, avatar_url: c.teacher_avatar } }] : [];
  }).slice(0, LIMIT);
}

const list = document.getElementById('upcoming')!;
const template = document.getElementById('upcoming-card') as HTMLTemplateElement;
const locale = document.documentElement.lang === 'en' ? 'en-GB' : 'id-ID';
const date = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });

function image(element: HTMLImageElement, src: string | null, allowed: RegExp) {
  if (src && allowed.test(src)) element.src = src; else element.remove();
}

load().then(classes => {
  if (!classes.length) { list.querySelector<HTMLElement>('.none')!.hidden = false; return; }
  for (const c of classes) {
    const card = template.content.cloneNode(true) as DocumentFragment;
    const put = (name: string, text: string) => { card.querySelector('.' + name)!.textContent = text; };
    card.querySelector('a')!.href = '/kelas/#kelas-' + c.id;
    image(card.querySelector('.thumb img')!, c.training.banner_url, /^(https:\/\/|\/banners\/|data:image\/jpeg;base64,)/);
    image(card.querySelector('.face')!, c.teacher.avatar_url, /^(https:\/\/|\/avatars\/)/);
    put('when', date.format(new Date(c.starts_at)) + ' WIB');
    put('title', c.training.title);
    put('name', c.teacher.full_name);
    if (onSale(c.training)) put('was', rupiah(c.training.price_idr)); else card.querySelector('.was')!.remove();
    put('now', rupiah(priceNow(c.training)) + ' · ' + c.training.duration_minutes + ' ' + list.dataset.minutes);
    list.append(card);
  }
}).catch(error => console.error(error)); // tombol ke halaman kelas tetap ada

// Bagian testimoni baru muncul kalau sudah ada yang disetujui.
getTestimonials('class').then(all => {
  if (!all.length) return;
  const section = document.getElementById('testimoni')!;
  const item = document.getElementById('testimonial-card') as HTMLTemplateElement;
  for (const q of all.slice(0, 3)) {
    const card = item.content.cloneNode(true) as DocumentFragment;
    const put = (name: string, text: string) => { card.querySelector('.' + name)!.textContent = text; };
    put('body', '“' + q.body + '”');
    image(card.querySelector('.face')!, q.avatar_url, /^(https:\/\/|\/avatars\/)/);
    put('author', q.name);
    put('about-author', [q.headline, q.training_title].filter(Boolean).join(' · '));
    section.querySelector('ul')!.append(card);
  }
  section.hidden = false;
}).catch(error => console.error(error));
