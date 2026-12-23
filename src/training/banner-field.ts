// Isian gambar banner: pilih berkas, geser dan perbesar di bingkai 5:2, lalu simpan persis seperti yang tampil.
const WIDTH = 1200, HEIGHT = 480;

export interface BannerField {
  key: string;
  element: HTMLElement;
  /** undefined: tidak diubah. null: dihapus. Blob: gambar baru yang sudah dipotong. */
  value(): Promise<Blob | null | undefined>;
}

export function bannerField(key: string, current: string | null): BannerField {
  const element = document.createElement('div');
  element.className = 'banner-field';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Gambar banner');
  element.innerHTML = `<b>Gambar banner</b>
    <div class="banner" data-part="current"><img alt="Banner saat ini" referrerpolicy="no-referrer"></div>
    <div data-part="crop">
      <canvas width="${WIDTH}" height="${HEIGHT}" tabindex="0" role="img" aria-label="Bagian gambar yang akan tampil. Geser dengan tombol panah."></canvas>
      <label class="zoom">Perbesar<input type="range" min="1" max="4" step="0.01" value="1"></label>
      <p class="muted">Geser gambarnya untuk mengatur bagian yang tampil.</p>
    </div>
    <p class="muted" data-part="message" role="status"></p>
    <div class="row"><button type="button" class="btn ghost" data-part="pick"></button><button type="button" class="btn ghost" data-part="undo"></button></div>
    <input type="file" accept="image/jpeg,image/png,image/webp" hidden>
    <p class="muted">Hasilnya mendatar dengan rasio 5:2, dari berkas JPG, PNG, atau WebP. Kalau dikosongkan, training memakai corak berwarna sebagai gantinya.</p>`;
  const find = <T extends HTMLElement>(name: string) => element.querySelector<T>(`[data-part=${name}]`)!;
  const canvas = element.querySelector('canvas')!;
  const context = canvas.getContext('2d')!;
  const zoom = element.querySelector<HTMLInputElement>('input[type=range]')!;
  const file = element.querySelector<HTMLInputElement>('input[type=file]')!;
  const message = find('message'), pick = find<HTMLButtonElement>('pick'), undo = find<HTMLButtonElement>('undo');
  if (current) find('current').querySelector('img')!.src = current;

  let image: HTMLImageElement | null = null;
  let removed = false;
  let centerX = 0, centerY = 0; // titik tengah potongan, dalam piksel gambar asli

  const scale = () => Math.max(WIDTH / image!.naturalWidth, HEIGHT / image!.naturalHeight) * Number(zoom.value);
  function paint() {
    if (!image) return;
    const width = WIDTH / scale(), height = HEIGHT / scale();
    const clamp = (value: number, half: number, size: number) => Math.min(Math.max(value, half), size - half);
    centerX = clamp(centerX, width / 2, image.naturalWidth);
    centerY = clamp(centerY, height / 2, image.naturalHeight);
    context.fillStyle = 'white'; // latar untuk gambar transparan, karena hasilnya JPG
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, centerX - width / 2, centerY - height / 2, width, height, 0, 0, WIDTH, HEIGHT);
    message.textContent = width < 700 ? 'Bagian ini kecil, jadi hasilnya bisa terlihat buram. Kurangi perbesarannya atau pakai gambar yang lebih besar.' : '';
  }
  function update() {
    const kept = !!current && !removed;
    find('crop').hidden = !image;
    find('current').hidden = !!image || !kept;
    pick.textContent = image || kept ? 'Ganti gambar' : 'Pilih gambar';
    undo.textContent = image ? 'Batal pakai gambar ini' : removed ? 'Kembalikan gambar' : 'Hapus gambar';
    undo.hidden = !image && !current;
    paint();
  }
  // Geser gambar sejauh sekian piksel hasil.
  const move = (x: number, y: number) => { if (image) { centerX -= x / scale(); centerY -= y / scale(); paint(); } };

  pick.addEventListener('click', () => file.click());
  undo.addEventListener('click', () => {
    if (image) image = null; else removed = !removed;
    message.textContent = '';
    update();
  });
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    file.value = ''; // supaya berkas yang sama bisa dipilih lagi
    if (!chosen) return;
    const next = new Image();
    next.src = URL.createObjectURL(chosen);
    try { await next.decode(); } catch { message.textContent = 'Gambar ini tidak bisa dibuka. Pakai berkas JPG, PNG, atau WebP.'; return; }
    finally { URL.revokeObjectURL(next.src); }
    image = next;
    centerX = next.naturalWidth / 2;
    centerY = next.naturalHeight / 2;
    zoom.value = '1';
    update();
  });
  zoom.addEventListener('input', paint);
  let last = { x: 0, y: 0 };
  canvas.addEventListener('pointerdown', event => { canvas.setPointerCapture(event.pointerId); last = { x: event.clientX, y: event.clientY }; });
  canvas.addEventListener('pointermove', event => {
    if (!canvas.hasPointerCapture(event.pointerId)) return;
    const ratio = WIDTH / canvas.clientWidth;
    move((event.clientX - last.x) * ratio, (event.clientY - last.y) * ratio);
    last = { x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener('keydown', event => {
    const step = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[event.key];
    if (step) { event.preventDefault(); move(step[0], step[1]); }
  });
  update();

  return {
    key, element,
    value: async () => {
      if (!image) return removed ? null : undefined;
      const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.88));
      if (!blob) throw new Error('Gambar banner gagal diproses. Coba gambar lain.');
      return blob;
    },
  };
}
