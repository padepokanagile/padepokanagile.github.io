// Isian deskripsi. Editornya cukup besar, jadi baru dimuat saat formulirnya dibuka.
import type { Editing } from './rich-editor';
import { esc } from './public';

export interface RichField {
  key: string;
  element: HTMLElement;
  /** HTML sederhana untuk rich(). Gambar baru diunggah lebih dulu lewat `upload`. */
  value(upload: (image: Blob) => Promise<string>): Promise<string>;
  destroy(): void;
}

export function richField(key: string, label: string, current: string): RichField {
  const element = document.createElement('div');
  element.className = 'rich-field';
  element.innerHTML = `<b>${esc(label)}</b><p class="muted" role="status">Memuat editor…</p>`;
  const status = element.querySelector('p')!;
  let editing: Editing | null = null, gone = false;
  import('./rich-editor').then(({ edit }) => {
    if (gone) return;
    editing = edit(label, current, text => { status.textContent = text; });
    status.textContent = '';
    status.before(editing.element);
  }).catch(error => { console.error(error); status.textContent = 'Editor gagal dimuat. Periksa koneksimu, lalu muat ulang halaman ini.'; });
  return {
    key, element,
    value(upload) {
      // Jangan sampai deskripsi lama terhapus hanya karena editornya belum tampil.
      if (!editing) throw new Error('Editor deskripsi belum siap. Tunggu sebentar, atau muat ulang halaman ini.');
      return editing.value(upload);
    },
    destroy() { gone = true; editing?.destroy(); },
  };
}
