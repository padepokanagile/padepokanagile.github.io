// Editor deskripsi: yang terlihat saat menulis sama dengan yang tampil di halaman kelas.
import boldIcon from 'bootstrap-icons/icons/type-bold.svg?raw';
import italicIcon from 'bootstrap-icons/icons/type-italic.svg?raw';
import headingIcon from 'bootstrap-icons/icons/type-h3.svg?raw';
import bulletIcon from 'bootstrap-icons/icons/list-ul.svg?raw';
import numberIcon from 'bootstrap-icons/icons/list-ol.svg?raw';
import linkIcon from 'bootstrap-icons/icons/link-45deg.svg?raw';
import { esc } from './public';
import { paragraphs, rich, safeLink } from './rich-text';

export interface RichField { key: string; element: HTMLElement; value(): string }

const BLOCKS = 'p,div,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,pre,section,article,header,footer,main,table,tbody,thead,tr,td,th,hr';
const SKIP = 'script,style,meta,link,title,template,img,svg,button,input,textarea,select';
const isElement = (node: Node): node is HTMLElement => node.nodeType === 1;
const isList = (node: Node) => isElement(node) && node.matches('ul,ol');
const trim = (html: string) => html.replace(/^(\s|<br>)+|(\s|<br>)+$/g, '');

// Isi sebaris: hanya tebal, miring, tautan, dan ganti baris yang dipertahankan.
function inline(node: Node): string {
  if (node.nodeType === 3) return esc((node.textContent ?? '').replace(/\s+/g, ' '));
  if (!isElement(node) || node.matches(SKIP)) return '';
  if (node.tagName === 'BR') return '<br>';
  let html = [...node.childNodes].map(inline).join('');
  if (!trim(html)) return html;
  if (node.matches(BLOCKS)) html = trim(html) + '<br>';
  // Google Docs membungkus semuanya dengan <b style="font-weight:normal">, jadi gayanya diperiksa lebih dulu.
  const weight = node.style.fontWeight, slant = node.style.fontStyle;
  if (weight ? weight === 'bold' || Number(weight) >= 600 : node.matches('b,strong')) html = `<strong>${html}</strong>`;
  if (slant ? slant === 'italic' : node.matches('i,em')) html = `<em>${html}</em>`;
  const href = node.tagName === 'A' ? node.getAttribute('href') ?? '' : '';
  return safeLink(href) ? `<a href="${esc(href)}">${html}</a>` : html;
}

function list(el: Element): string {
  const items: string[] = [];
  for (const child of el.children) {
    // Sebagian browser menaruh daftar bertingkat di sebelah <li>, bukan di dalamnya.
    const inner = isList(child) ? [child] : [...child.childNodes];
    const text = trim(inner.filter(n => !isList(n)).map(inline).join('')), nested = inner.filter(isList).map(n => list(n as Element)).join('');
    if (!text && nested && items.length) items[items.length - 1] += nested;
    else if (text || nested) items.push(text + nested);
  }
  const tag = el.tagName.toLowerCase();
  return items.length ? `<${tag}>${items.map(item => `<li>${item}</li>`).join('')}</${tag}>` : '';
}

// Dari DOM editor atau hasil tempel ke HTML sederhana yang dibaca rich().
function clean(parent: Node): string {
  let html = '', line = '';
  const flush = () => { const text = trim(line); if (text) html += `<p>${text}</p>`; line = ''; };
  for (const node of parent.childNodes) {
    if (!isElement(node) || !(node.matches(BLOCKS) || node.querySelector(BLOCKS))) { line += inline(node); continue; }
    if (node.matches(SKIP)) continue;
    flush();
    if (isList(node)) html += list(node);
    else if (/^H[1-6]$/.test(node.tagName)) { const text = trim(inline(node).replace(/<\/?strong>/g, '')); if (text) html += `<h3>${text}</h3>`; }
    else html += clean(node);
  }
  flush();
  return html;
}

export function richField(key: string, label: string, current: string): RichField {
  const tools = [
    ['bold', 'Tebal', boldIcon], ['italic', 'Miring', italicIcon], ['heading', 'Subjudul', headingIcon],
    ['insertUnorderedList', 'Daftar berpoin', bulletIcon], ['insertOrderedList', 'Daftar bernomor', numberIcon], ['link', 'Tautan', linkIcon],
  ];
  const element = document.createElement('div');
  element.className = 'rich-field';
  element.innerHTML = `<b>${esc(label)}</b>
    <div class="editor">
      <div class="tools" role="toolbar" aria-label="Format ${esc(label.toLowerCase())}">${tools.map(([name, title, svg]) => `<button type="button" data-tool="${name}" title="${title}" aria-label="${title}" aria-pressed="false">${svg}</button>`).join('')}</div>
      <div class="address" hidden><input type="text" inputmode="url" placeholder="https://" aria-label="Alamat tautan"><button type="button" class="btn" data-part="apply">Pasang</button><button type="button" class="btn ghost" data-part="remove">Hapus tautan</button></div>
      <div class="rich" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${esc(label)}">${rich(current) || '<p><br></p>'}</div>
    </div>
    <p class="muted" data-part="message" role="status"></p>`;
  const area = element.querySelector<HTMLElement>('.rich')!, address = element.querySelector<HTMLElement>('.address')!, input = address.querySelector('input')!;
  const find = (name: string) => element.querySelector<HTMLElement>(`[data-part=${name}]`)!;
  const message = find('message'), remove = find('remove');
  let saved: Range | null = null; // pilihan teks terakhir, karena mengisi alamat tautan memindahkan fokus

  const run = (command: string, value?: string) => {
    document.execCommand('styleWithCSS', false, 'false');
    document.execCommand(command, false, value);
  };
  const range = () => {
    const selection = getSelection();
    return selection?.rangeCount && area.contains(selection.getRangeAt(0).commonAncestorContainer) ? selection.getRangeAt(0) : null;
  };
  const around = (selector: string) => {
    const node = range()?.startContainer;
    const found = node && (isElement(node) ? node : node.parentElement)?.closest<HTMLElement>(selector);
    return found && found !== area && area.contains(found) ? found : null;
  };
  const restore = () => {
    const wanted = saved;
    area.focus();
    if (wanted) { const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(wanted); }
  };
  function mark() {
    if (!range()) return;
    const inList = around('ul,ol')?.tagName;
    const on: Record<string, boolean> = {
      bold: document.queryCommandState('bold'), italic: document.queryCommandState('italic'), heading: !!around('h3'), link: !!around('a'),
      insertUnorderedList: inList === 'UL', insertOrderedList: inList === 'OL',
    };
    element.querySelectorAll<HTMLElement>('[data-tool]').forEach(button => button.setAttribute('aria-pressed', String(on[button.dataset.tool!])));
  }
  // Hanya dipasang selama editornya dipakai, supaya editor lama tidak tertinggal di dokumen.
  area.addEventListener('focus', () => { document.execCommand('defaultParagraphSeparator', false, 'p'); document.addEventListener('selectionchange', mark); });
  area.addEventListener('blur', () => { document.removeEventListener('selectionchange', mark); });

  const toolbar = element.querySelector<HTMLElement>('.tools')!;
  toolbar.addEventListener('mousedown', event => event.preventDefault()); // pilihan teksnya jangan hilang
  toolbar.addEventListener('click', event => {
    const name = (event.target as HTMLElement).closest<HTMLElement>('[data-tool]')?.dataset.tool;
    if (!name) return;
    if (!range()) area.focus();
    message.textContent = '';
    if (name === 'link') {
      const anchor = around('a');
      saved = range()?.cloneRange() ?? null;
      if (anchor) { saved = document.createRange(); saved.selectNodeContents(anchor); }
      address.hidden = !address.hidden;
      input.value = anchor?.getAttribute('href') ?? '';
      remove.hidden = !anchor;
      if (!address.hidden) input.focus();
      return;
    }
    if (name === 'heading') run('formatBlock', around('h3') ? '<p>' : '<h3>'); else run(name);
    mark();
  });
  function apply() {
    let href = input.value.trim();
    if (/^[^\s@:/]+@[^\s@/]+\.[^\s@/]+$/.test(href)) href = 'mailto:' + href;
    else if (href && !/^[a-z][a-z0-9+.-]*:/i.test(href)) href = 'https://' + href;
    if (!safeLink(href)) { message.textContent = 'Isi alamat tautan yang lengkap, misalnya https://padepokanagile.id'; return; }
    message.textContent = '';
    restore();
    if (range()?.collapsed ?? true) run('insertHTML', `<a href="${esc(href)}">${esc(href.replace(/^mailto:/, ''))}</a>`); else run('createLink', href);
    address.hidden = true;
    mark();
  }
  find('apply').addEventListener('click', apply);
  remove.addEventListener('click', () => { restore(); run('unlink'); address.hidden = true; mark(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); apply(); }
    if (event.key === 'Escape') { address.hidden = true; restore(); }
  });

  area.addEventListener('paste', event => {
    event.preventDefault();
    const html = event.clipboardData?.getData('text/html');
    const pasted = (html && clean(new DOMParser().parseFromString(html, 'text/html').body)) || paragraphs(event.clipboardData?.getData('text/plain') ?? '');
    // Satu paragraf ditempel sebaris, supaya tidak memecah kalimat yang sedang ditulis.
    const single = pasted.startsWith('<p>') && pasted.indexOf('</p>') === pasted.length - 4;
    if (pasted) run('insertHTML', single ? pasted.slice(3, -4) : pasted);
  });
  area.addEventListener('drop', event => event.preventDefault());
  // Garis bawah dan coret tidak disimpan, jadi pintasannya dimatikan.
  area.addEventListener('beforeinput', event => { if (/^format(Underline|StrikeThrough)$/.test(event.inputType)) event.preventDefault(); });
  area.addEventListener('click', event => { if ((event.target as HTMLElement).closest('a')) event.preventDefault(); });

  return { key, element, value: () => clean(area) };
}
