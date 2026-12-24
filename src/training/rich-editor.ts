// Editor deskripsi (Tiptap): yang terlihat saat menulis sama dengan yang tampil di halaman kelas.
// Keluarannya hanya memakai tag yang dikenal rich() di rich-text.ts.
import { Editor, Extension, Node } from '@tiptap/core';
import { BulletList } from '@tiptap/extension-list';
import type { Node as Doc } from '@tiptap/pm/model';
import { NodeSelection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import boldIcon from 'bootstrap-icons/icons/type-bold.svg?raw';
import italicIcon from 'bootstrap-icons/icons/type-italic.svg?raw';
import headingIcon from 'bootstrap-icons/icons/type-h3.svg?raw';
import bulletIcon from 'bootstrap-icons/icons/list-ul.svg?raw';
import numberIcon from 'bootstrap-icons/icons/list-ol.svg?raw';
import cardsIcon from 'bootstrap-icons/icons/grid.svg?raw';
import foldIcon from 'bootstrap-icons/icons/chevron-bar-expand.svg?raw';
import imageIcon from 'bootstrap-icons/icons/image.svg?raw';
import linkIcon from 'bootstrap-icons/icons/link-45deg.svg?raw';
import undoIcon from 'bootstrap-icons/icons/arrow-counterclockwise.svg?raw';
import { esc } from './public';
import { rich, safeLink, safeVideo } from './rich-text';

export interface Editing { element: HTMLElement; value(upload: (image: Blob) => Promise<string>): Promise<string>; destroy(): void }

const MAX_WIDTH = 1600, MAX_HEIGHT = 2400, MAX_BYTES = 2_000_000; // batas bucket "banners": JPG 2 MB

const Picture = Node.create({
  name: 'picture', group: 'block', atom: true, draggable: true,
  addAttributes: () => ({ src: { default: '' }, alt: { default: '' } }),
  parseHTML: () => [{ tag: 'img[src]' }],
  renderHTML: ({ HTMLAttributes }) => ['img', HTMLAttributes],
});

// Hanya supaya video yang sudah ada di deskripsi tidak hilang saat disimpan ulang.
const Video = Node.create({
  name: 'video', group: 'block', atom: true, draggable: true,
  addAttributes: () => ({ src: { default: '' } }),
  parseHTML: () => [{ tag: 'video[src]', getAttrs: element => safeVideo(element.getAttribute('src') ?? '') && null }],
  renderHTML: ({ HTMLAttributes }) => ['video', HTMLAttributes],
});

// Di editor selalu terbuka, karena <details> asli membuka dan menutup sendiri saat diketik.
const view = (className: string) => () => { const dom = document.createElement('div'); dom.className = className; return { dom, contentDOM: dom }; };
const FoldTitle = Node.create({
  name: 'foldTitle', content: 'text*', marks: '', defining: true,
  parseHTML: () => [{ tag: 'summary' }],
  renderHTML: () => ['summary', 0],
  addNodeView: () => view('fold-title'),
});
const Fold = Node.create({
  name: 'fold', group: 'block', content: 'foldTitle block+', defining: true,
  parseHTML: () => [{ tag: 'details' }],
  renderHTML: () => ['details', 0],
  addNodeView: () => view('fold'),
});

// Kedalaman lipatan yang memuat kursor, atau 0.
function foldDepth({ selection: { $from } }: EditorState) {
  for (let depth = $from.depth; depth > 0; depth--) if ($from.node(depth).type.name === 'fold') return depth;
  return 0;
}
function unfold(state: EditorState, tr: Transaction) {
  const depth = foldDepth(state);
  if (!depth) return false;
  const { $from } = state.selection, fold = $from.node(depth), at = $from.before(depth);
  const blocks: Doc[] = [state.schema.nodes.paragraph.create(null, fold.child(0).content)];
  fold.forEach((child, _, index) => { if (index) blocks.push(child); });
  tr.replaceWith(at, at + fold.nodeSize, blocks);
  // Pembungkusnya hilang, jadi semua posisi di dalamnya maju satu.
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(at, $from.pos - 1)))).scrollIntoView();
  return true;
}
function foldUp(state: EditorState, tr: Transaction) {
  const { $from, to } = state.selection, { fold, foldTitle, paragraph } = state.schema.nodes;
  // Paragraf atau subjudul tempat kursor menjadi judul lipatannya.
  const own = $from.depth === 1 && $from.parent.isTextblock;
  const title = own ? $from.parent.textContent : '';
  const node = fold.create(null, [foldTitle.create(null, title ? state.schema.text(title) : null), paragraph.create()]);
  const at = own ? $from.before(1) : $from.depth ? $from.after(1) : to;
  tr.replaceWith(at, own ? $from.after(1) : at, node);
  tr.setSelection(TextSelection.create(tr.doc, at + 2 + title.length)).scrollIntoView();
  return true;
}
const FoldKeys = Extension.create({
  name: 'foldKeys', priority: 1000,
  addKeyboardShortcuts() {
    return {
      // Dari judul ke isinya; dari baris kosong terakhir ke luar lipatan.
      Enter: () => this.editor.commands.command(({ state, tr }) => {
        const { $from, empty } = state.selection;
        if ($from.parent.type.name === 'foldTitle') {
          tr.setSelection(TextSelection.near(tr.doc.resolve($from.after()))).scrollIntoView();
          return true;
        }
        const depth = $from.depth - 1;
        if (!empty || depth < 1 || $from.parent.content.size || $from.node(depth).type.name !== 'fold') return false;
        const fold = $from.node(depth);
        if ($from.index(depth) !== fold.childCount - 1) return false;
        let after = $from.after(depth);
        if (fold.childCount > 2) { tr.delete($from.before(), $from.after()); after -= $from.parent.nodeSize; }
        tr.insert(after, state.schema.nodes.paragraph.create());
        tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView();
        return true;
      }),
      Backspace: () => this.editor.commands.command(({ state, tr }) => {
        const { $from, empty } = state.selection;
        return empty && $from.parent.type.name === 'foldTitle' && $from.parentOffset === 0 && unfold(state, tr);
      }),
    };
  },
});

// Daftar berpoin biasa, atau deretan kartu dengan isi yang sama.
const Bullets = BulletList.extend({
  addAttributes: () => ({ cards: { default: false, parseHTML: element => element.classList.contains('cards'), renderHTML: ({ cards }) => cards ? { class: 'cards' } : {} } }),
});

async function shrink(file: Blob): Promise<Blob> {
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try { await image.decode(); } catch { throw new Error('Gambar ini tidak bisa dibuka. Pakai berkas JPG, PNG, atau WebP.'); }
  finally { URL.revokeObjectURL(image.src); }
  const scale = Math.min(1, MAX_WIDTH / image.naturalWidth, MAX_HEIGHT / image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d')!;
  context.fillStyle = 'white'; // latar untuk gambar transparan, karena hasilnya JPG
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.88, 0.75, 0.6]) {
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  throw new Error('Gambar ini terlalu besar. Coba gambar yang lebih kecil.');
}

export function edit(label: string, current: string, say: (text: string) => void): Editing {
  const tools: [name: string, title: string, svg: string][] = [
    ['bold', 'Tebal', boldIcon], ['italic', 'Miring', italicIcon], ['heading', 'Subjudul', headingIcon],
    ['bullets', 'Daftar berpoin', bulletIcon], ['numbers', 'Daftar bernomor', numberIcon],
    ['cards', 'Kartu: tiap poin menjadi satu kartu', cardsIcon], ['fold', 'Lipatan: judul yang bisa dibuka, misalnya untuk tanya jawab', foldIcon],
    ['image', 'Gambar', imageIcon], ['link', 'Tautan', linkIcon], ['undo', 'Urungkan', undoIcon],
  ];
  const element = document.createElement('div');
  element.className = 'editor';
  element.innerHTML = `<div class="tools" role="toolbar" aria-label="Format ${esc(label.toLowerCase())}">${tools.map(([name, title, svg]) => `<button type="button" data-tool="${name}" title="${title}" aria-label="${title}">${svg}</button>`).join('')}</div>
    <div class="extra" data-part="address" hidden><input type="text" inputmode="url" placeholder="https://" aria-label="Alamat tautan"><button type="button" class="btn" data-part="apply">Pasang</button><button type="button" class="btn ghost" data-part="unlink">Hapus tautan</button></div>
    <div class="extra" data-part="picture" hidden><input type="text" maxlength="200" placeholder="Isi gambar, untuk yang tidak bisa melihatnya" aria-label="Keterangan gambar"><button type="button" class="btn ghost" data-part="erase">Hapus gambar</button></div>
    <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden>`;
  const find = (name: string) => element.querySelector<HTMLElement>(`[data-part=${name}]`)!;
  const address = find('address'), addressInput = address.querySelector('input')!, picture = find('picture'), altInput = picture.querySelector('input')!;
  const file = element.querySelector<HTMLInputElement>('input[type=file]')!;
  const blobs = new Map<string, Blob>(); // gambar baru yang belum diunggah, menurut alamat sementaranya

  async function add(files: Iterable<File>) {
    say('');
    for (const chosen of files) {
      try {
        const blob = await shrink(chosen);
        if (editor.isDestroyed) return;
        const src = URL.createObjectURL(blob);
        blobs.set(src, blob);
        const { $to, to } = editor.state.selection;
        // Setelah blok tempat kursor, bukan di tengah kalimatnya. Di dalam lipatan tetap di dalamnya.
        const depth = foldDepth(editor.state) ? foldDepth(editor.state) + 1 : 1;
        editor.chain().focus().insertContentAt($to.depth >= depth ? $to.after(depth) : to, { type: 'picture', attrs: { src } }).run();
      } catch (error) { say((error as Error).message); }
    }
  }
  const images = (data: DataTransfer | null) => [...data?.files ?? []].filter(f => f.type.startsWith('image/'));

  const editor = new Editor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [3] }, bulletList: false, blockquote: false, code: false, codeBlock: false, horizontalRule: false, strike: false, underline: false,
        link: { openOnClick: false, defaultProtocol: 'https', HTMLAttributes: { target: null, rel: null }, isAllowedUri: safeLink },
      }),
      Bullets, Picture, Video, Fold, FoldTitle, FoldKeys,
    ],
    content: rich(current),
    editorProps: {
      attributes: { class: 'rich', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label },
      transformPastedHTML(html) {
        const { body } = new DOMParser().parseFromString(html, 'text/html');
        // Gambar dari situs lain bisa hilang kapan saja, jadi hanya gambar yang sudah tersimpan di sini yang ikut.
        body.querySelectorAll('img').forEach(img => { const src = img.getAttribute('src') ?? ''; if (!blobs.has(src) && !src.includes('/storage/v1/object/public/banners/')) img.remove(); });
        body.querySelectorAll('h1,h2,h4,h5,h6').forEach(old => { const h = document.createElement('h3'); h.append(...old.childNodes); old.replaceWith(h); });
        // Google Docs membungkus semuanya dengan <b style="font-weight:normal">.
        body.querySelectorAll<HTMLElement>('b').forEach(b => { if (/^(normal|400)$/.test(b.style.fontWeight)) b.replaceWith(...b.childNodes); });
        return body.innerHTML;
      },
      handlePaste(_, event) {
        const found = images(event.clipboardData);
        if (!found.length || event.clipboardData?.getData('text/plain')) return false;
        add(found);
        return true;
      },
      handleDrop(_, event) {
        const found = images(event.dataTransfer);
        if (found.length) { event.preventDefault(); add(found); }
        return !!event.dataTransfer?.files.length;
      },
    },
    onTransaction: () => mark(),
  });
  element.append(editor.view.dom);

  function mark() {
    const cards = editor.isActive('bulletList', { cards: true });
    const on: Record<string, boolean> = {
      bold: editor.isActive('bold'), italic: editor.isActive('italic'), heading: editor.isActive('heading'), bullets: editor.isActive('bulletList') && !cards,
      numbers: editor.isActive('orderedList'), cards, fold: editor.isActive('fold'), link: editor.isActive('link'),
    };
    for (const [name, value] of Object.entries(on)) element.querySelector(`[data-tool=${name}]`)!.setAttribute('aria-pressed', String(value));
    element.querySelector<HTMLButtonElement>('[data-tool=undo]')!.disabled = !editor.can().undo();
    const { selection } = editor.state, chosen = selection instanceof NodeSelection && selection.node.type.name === 'picture' ? selection.node : null;
    picture.hidden = !chosen;
    if (chosen && document.activeElement !== altInput) altInput.value = chosen.attrs.alt;
  }
  mark();

  const run: Record<string, () => void> = {
    bold: () => editor.chain().focus().toggleBold().run(),
    italic: () => editor.chain().focus().toggleItalic().run(),
    heading: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
    numbers: () => editor.chain().focus().toggleOrderedList().run(),
    bullets: () => { if (editor.isActive('bulletList', { cards: true })) editor.chain().focus().updateAttributes('bulletList', { cards: false }).run(); else editor.chain().focus().toggleBulletList().run(); },
    cards: () => {
      if (editor.isActive('bulletList', { cards: true })) editor.chain().focus().toggleBulletList().run();
      else if (editor.isActive('bulletList')) editor.chain().focus().updateAttributes('bulletList', { cards: true }).run();
      else editor.chain().focus().toggleBulletList().updateAttributes('bulletList', { cards: true }).run();
    },
    fold: () => editor.chain().focus().command(({ state, tr }) => foldDepth(state) ? unfold(state, tr) : foldUp(state, tr)).run(),
    image: () => file.click(),
    link: () => {
      address.hidden = !address.hidden;
      addressInput.value = editor.getAttributes('link').href ?? '';
      find('unlink').hidden = !editor.isActive('link');
      if (!address.hidden) addressInput.focus();
    },
    undo: () => editor.chain().focus().undo().run(),
  };
  const toolbar = element.querySelector('.tools')!;
  toolbar.addEventListener('mousedown', event => event.preventDefault()); // fokusnya tetap di tulisan
  toolbar.addEventListener('click', event => {
    const name = (event.target as HTMLElement).closest<HTMLElement>('[data-tool]')?.dataset.tool;
    if (!name) return;
    say('');
    editor.view.focus(); // langsung, karena focus() milik Tiptap menunggu frame berikutnya
    run[name]();
  });
  file.addEventListener('change', () => { const chosen = [...file.files ?? []]; file.value = ''; add(chosen); });

  function apply() {
    let href = addressInput.value.trim();
    if (/^[^\s@:/]+@[^\s@/]+\.[^\s@/]+$/.test(href)) href = 'mailto:' + href;
    else if (href && !/^[a-z][a-z0-9+.-]*:/i.test(href)) href = 'https://' + href;
    if (!safeLink(href)) return say('Isi alamat tautan yang lengkap, misalnya https://padepokanagile.id');
    say('');
    address.hidden = true;
    editor.view.focus();
    if (editor.state.selection.empty && !editor.isActive('link')) editor.chain().focus().insertContent({ type: 'text', text: href.replace(/^mailto:/, ''), marks: [{ type: 'link', attrs: { href } }] }).run();
    else editor.chain().focus().extendMarkRange('link').setLink({ href }).command(({ tr }) => {
      // Kursor ke belakang tautannya, supaya ketikan berikutnya tidak menimpanya.
      tr.setSelection(TextSelection.create(tr.doc, tr.selection.to));
      tr.removeStoredMark(tr.doc.type.schema.marks.link);
      return true;
    }).run();
  }
  find('apply').addEventListener('click', apply);
  find('unlink').addEventListener('click', () => { address.hidden = true; editor.chain().focus().extendMarkRange('link').unsetLink().run(); });
  addressInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); apply(); }
    if (event.key === 'Escape') { address.hidden = true; editor.view.focus(); }
  });
  altInput.addEventListener('input', () => editor.commands.updateAttributes('picture', { alt: altInput.value.replace(/[<>]/g, '') }));
  altInput.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); editor.view.focus(); } });
  find('erase').addEventListener('click', () => editor.chain().focus().deleteSelection().run());

  return {
    element,
    async value(upload) {
      let html = editor.getHTML();
      for (const [src, blob] of blobs) if (html.includes(src)) html = html.replaceAll(src, await upload(blob));
      // Baris kosong tidak disimpan; jaraknya sudah diatur gaya halamannya.
      for (let before = ''; before !== html;) { before = html; html = html.replace(/<(p|h3|li|ul|ol)( class="cards")?>(<br>|\s)*<\/\1>|<details><summary><\/summary><\/details>/g, ''); }
      return html;
    },
    destroy() { editor.destroy(); for (const src of blobs.keys()) URL.revokeObjectURL(src); },
  };
}
