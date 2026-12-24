// Deskripsi training: HTML dengan sedikit tag, atau teks biasa untuk yang ditulis sebelum ada editornya.
// Dipakai saat build dan di browser, jadi tidak boleh menyentuh DOM.
import { esc } from './public';

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decode = (text: string) => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => entities[name]);
const isRich = (text: string) => /^<(p|h3|ul|ol|details|img)[ >]/.test(text);
export const safeLink = (href: string) => /^(https?:\/\/|mailto:)[^\s"'<>]+$/i.test(href);
const safeImage = (src: string) => /^(https:\/\/[^\s"'<>]+|data:image\/jpeg;base64,[A-Za-z0-9+/=]+)$/.test(src);

// Video tidak diunggah lewat editor: berkas .mp4 dan gambar awalnya (.jpg, nama sama) ada di public/video.
export const safeVideo = (src: string) => /^\/video\/[\w-]+\.mp4$/.test(src);

// Tanda milik data contoh dari seed.mjs.
export const summary = (description: string) => description.replace(/\s*\[contoh\](?=(<\/\w+>)*$)/, '').trim();

const paragraphs = (text: string) => text.split(/\n\s*\n/).filter(part => part.trim()).map(part => `<p>${esc(part.trim()).replace(/\r?\n/g, '<br>')}</p>`).join('');

// Aman untuk innerHTML: hanya tag di bawah ini yang lolos, atributnya ditulis ulang di sini, dan selalu tertutup rapi.
export function rich(description: string): string {
  const text = description.trim();
  if (!isRich(text)) return paragraphs(text);
  const open: string[] = [];
  let html = '';
  for (const token of text.split(/(<[^<>]*>)/)) {
    const tag = /^<(\/?)(p|br|strong|em|h3|ul|ol|li|a|img|video|details|summary)((?: [a-z-]+="[^"]*")*)>$/.exec(token);
    if (!tag) { html += esc(decode(token)); continue; }
    const [, closing, name, attributes] = tag;
    const attribute = (key: string) => decode(new RegExp(` ${key}="([^"]*)"`).exec(attributes)?.[1] ?? '');
    if (name === 'br') { html += '<br>'; continue; }
    if (name === 'img') {
      if (safeImage(attribute('src'))) html += `<img src="${esc(attribute('src'))}" alt="${esc(attribute('alt'))}" loading="lazy" referrerpolicy="no-referrer">`;
      continue;
    }
    if (name === 'video') {
      const src = attribute('src');
      if (!closing && safeVideo(src)) html += `<video src="${src}" poster="${src.replace(/mp4$/, 'jpg')}" aria-label="Video tanpa suara" autoplay muted loop playsinline controls preload="metadata"></video>`;
      continue;
    }
    if (closing) {
      const at = open.lastIndexOf(name);
      if (at >= 0) while (open.length > at) html += `</${open.pop()}>`;
      continue;
    }
    if (name === 'a' && !safeLink(attribute('href'))) continue;
    open.push(name);
    html += name === 'a' ? `<a href="${esc(attribute('href'))}" target="_blank" rel="noopener nofollow">`
      : name === 'ul' && attribute('class') === 'cards' ? '<ul class="cards">' : `<${name}>`;
  }
  while (open.length) html += `</${open.pop()}>`;
  return html;
}

const plain = (description: string) =>
  (isRich(description.trim()) ? decode(description.replace(/<\/(p|h3|li|summary)>|<(br|ul|ol)>/g, ' ').replace(/<[^<>]*>/g, '')) : description).replace(/\s+/g, ' ').trim();

// Paragraf pembukanya sebagai teks polos, untuk kartu kelas, pratinjau tautan, dan mesin pencari.
export function excerpt(description: string) {
  const text = summary(description);
  return (isRich(text) && plain(text.split(/<(?:h3|ul|ol|img|video|details)[ >]/)[0])) || plain(text);
}
