// Halaman satu training. trainingIntro dipakai saat build dan di browser, jadi tidak boleh menyentuh DOM.
import { lateNote } from './late';
import { priceNow, rupiah, saleEnd, slashed } from './price';
import { esc, getTestimonials, getTraining } from './public';
import { wantToBuy } from './purchase';
import { rich, summary } from './rich-text';
import type { Testimonial, TrainingPage } from './types';

const photo = (src: string | null, size: number) => /^(https:\/\/|\/avatars\/)/.test(src ?? '') ? `<img class="avatar" width="${size}" height="${size}" src="${esc(src)}" alt="" referrerpolicy="no-referrer">` : '';

// `schedule` diletakkan tepat di bawah harga, supaya tombol belinya langsung terlihat.
export function trainingIntro(t: Omit<TrainingPage, 'classes'>, schedule: string) {
  const banner = /^(https:\/\/|\/banners\/|data:image\/jpeg;base64,)/.test(t.banner_url ?? '') ? `<img class="cover" src="${esc(t.banner_url)}" alt="" referrerpolicy="no-referrer">` : '';
  return `${banner}<h1>${esc(t.title)}</h1>
    <p class="facts">${slashed(t)} <b>${rupiah(priceNow(t))}</b> per orang · ${t.duration_minutes} menit · online${saleEnd(t) ? `<small>${saleEnd(t)}</small>` : ''}</p>
    ${schedule}
    ${summary(t.description) ? `<h2>Tentang kelas ini</h2><div class="rich">${rich(summary(t.description))}</div>` : ''}
    <a class="teacher" href="/profil/#${esc(t.owner_id)}">${photo(t.owner.avatar_url, 40)}<span>${esc(t.owner.full_name)}<small>Product Owner, penanggung jawab isi training ini</small></span></a>`;
}

const when = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });

function schedule(t: TrainingPage) {
  if (!t.classes.length) return '<p class="muted">Belum ada jadwal untuk training ini. Kuasai topiknya? Kamu bisa membuka kelasnya sendiri.</p><p><a class="btn" href="/kelas/">Buka halaman kelas</a></p>';
  return `<ul class="dates">${t.classes.map(c => {
    const left = Math.max(c.capacity - c.paid, 0);
    return `<li><div><b>${when.format(new Date(c.starts_at))} WIB</b>
        <a class="teacher" href="/profil/#${esc(c.teacher_id)}">${photo(c.teacher.avatar_url, 40)}<span>${esc(c.teacher.full_name)}${c.teacher.headline ? `<small>${esc(c.teacher.headline)}</small>` : ''}</span></a></div>
      <div class="go"><span class="muted">${left ? `Sisa ${left} dari ${c.capacity} kursi` : 'Semua kursi terisi'}${left && lateNote(c.starts_at) ? `<br>${lateNote(c.starts_at)}` : ''}</span>${left ? `<a class="btn gold" href="/kelas/#kelas-${esc(c.id)}" data-buy="${esc(c.id)}">Daftar & bayar</a>` : ''}</div></li>`; }).join('')}</ul>`;
}

const quotes = (list: Testimonial[]) => list.length ? `<h2>Kata peserta</h2><ul class="list quotes">${list.map(q => `<li><p>“${esc(q.body)}”</p><div class="teacher">${photo(q.avatar_url, 40)}<span>${esc(q.name)}${q.headline ? `<small>${esc(q.headline)}</small>` : ''}</span></div></li>`).join('')}</ul>` : '';

// false kalau tidak ada training dengan alamat itu.
export async function showTraining(page: HTMLElement, slug: string): Promise<boolean> {
  const [t, testimonials] = await Promise.all([getTraining(slug), getTestimonials('class').catch(error => { console.error(error); return []; })]);
  if (!t) return false;
  document.title = t.title + ' | Padepokan Agile';
  page.innerHTML = `${trainingIntro(t, `<h2>Jadwal kelas</h2>${schedule(t)}`)}
    <div class="row"><button class="btn" id="copy">Salin tautan</button><span class="muted" id="status" role="status"></span></div>
    ${quotes(testimonials.filter(q => q.training_id === t.id).slice(0, 12))}`;
  // Halaman kelas yang membuat pesanannya, setelah masuk kalau perlu.
  page.querySelectorAll<HTMLElement>('[data-buy]').forEach(button => button.addEventListener('click', () => wantToBuy(button.dataset.buy!)));
  const link = `${location.origin}/kelas/${t.slug}/`;
  document.getElementById('copy')!.addEventListener('click', async () => {
    const status = document.getElementById('status')!;
    try { await navigator.clipboard.writeText(link); status.textContent = 'Tautan sudah disalin.'; } catch { status.textContent = 'Salin tautan ini: ' + link; }
  });
  return true;
}
