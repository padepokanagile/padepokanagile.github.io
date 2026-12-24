// Deskripsi training: HTML dengan sedikit tag, atau teks biasa untuk yang ditulis sebelum ada editornya.
// Dipakai saat build dan di browser, jadi tidak boleh menyentuh DOM.
import { esc } from './public';

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decode = (text: string) => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => entities[name]);
const isRich = (text: string) => /^<(p|h3|ul|ol)>/.test(text);
export const safeLink = (href: string) => /^(https?:\/\/|mailto:)[^\s"'<>]+$/i.test(href);

// Tanda milik data contoh dari seed.mjs.
export const summary = (description: string) => description.replace(/\s*\[contoh\](?=(<\/\w+>)*$)/, '').trim();

export const paragraphs = (text: string) => text.trim().split(/\n\s*\n/).filter(part => part.trim()).map(part => `<p>${esc(part.trim()).replace(/\r?\n/g, '<br>')}</p>`).join('');

// Aman untuk innerHTML: hanya tag di bawah ini yang lolos, tanpa atribut selain tautan, dan selalu tertutup rapi.
export function rich(description: string): string {
  const text = description.trim();
  if (!isRich(text)) return paragraphs(text);
  const open: string[] = [];
  let html = '';
  for (const token of text.split(/(<[^<>]*>)/)) {
    const tag = /^<(\/?)(p|br|strong|em|h3|ul|ol|li|a)(?: href="([^"]*)")?>$/.exec(token);
    if (!tag) { html += esc(decode(token)); continue; }
    const [, closing, name, address] = tag;
    if (name === 'br') html += '<br>';
    else if (closing) {
      const at = open.lastIndexOf(name);
      if (at >= 0) while (open.length > at) html += `</${open.pop()}>`;
    } else if (name !== 'a') { open.push(name); html += `<${name}>`; }
    else if (safeLink(decode(address ?? ''))) { open.push('a'); html += `<a href="${esc(decode(address))}" target="_blank" rel="noopener nofollow">`; }
  }
  while (open.length) html += `</${open.pop()}>`;
  return html;
}

// Teks polosnya, untuk pratinjau tautan dan mesin pencari.
export const plain = (description: string) =>
  (isRich(description.trim()) ? decode(description.replace(/<\/(p|h3|li)>|<(br|ul|ol)>/g, ' ').replace(/<[^<>]*>/g, '')) : description).replace(/\s+/g, ' ').trim();
