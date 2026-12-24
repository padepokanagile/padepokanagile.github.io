// Isian tanda tangan: digambar langsung atau dari foto. Kertasnya dibuang, jadi hasilnya PNG transparan yang dipotong pas.
const WIDTH = 900, HEIGHT = 360, MAX = 600;

export interface SignatureField { element: HTMLElement; value(): string }

function blank(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

// Tinta menjadi hitam, kertas menjadi transparan. null kalau tidak ada tintanya.
function ink(source: HTMLCanvasElement): HTMLCanvasElement | null {
  const { width, height } = source;
  const context = source.getContext('2d')!;
  const image = context.getImageData(0, 0, width, height), data = image.data;
  const light = new Uint8Array(width * height), count = new Uint32Array(256);
  for (let i = 0; i < light.length; i++) {
    const a = data[i * 4 + 3] / 255;
    light[i] = Math.round((0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) * a + 255 * (1 - a));
    count[light[i]]++;
  }
  // Terang kertasnya: nilai tengah semua piksel, karena tanda tangan hanya menutupi sebagian kecil.
  let paper = 0;
  for (let seen = 0; paper < 255; paper++) { seen += count[paper]; if (seen > light.length / 2) break; }
  let left = width, right = -1, top = height, bottom = -1;
  for (let i = 0; i < light.length; i++) {
    const alpha = Math.min(1, Math.max(0, (paper * 0.8 - light[i]) / (paper * 0.35)));
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 17;
    data[i * 4 + 3] = Math.round(alpha * 255);
    if (alpha > 0.4) { const x = i % width, y = (i - x) / width; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  }
  if (right - left < 20 || bottom - top < 5) return null;
  const clean = blank(width, height);
  clean.getContext('2d')!.putImageData(image, 0, 0);
  const w = right - left + 1, h = bottom - top + 1, scale = Math.min(1, MAX / w, MAX / h);
  const result = blank(w * scale, h * scale);
  const out = result.getContext('2d')!;
  out.imageSmoothingQuality = 'high';
  out.drawImage(clean, left, top, w, h, 0, 0, result.width, result.height);
  return result;
}

export function signatureField(): SignatureField {
  const element = document.createElement('div');
  element.className = 'signature-field';
  element.innerHTML = `<canvas width="${WIDTH}" height="${HEIGHT}" role="img" aria-label="Kotak tanda tangan. Gambar di sini, atau pilih gambar dengan tombol di bawah."></canvas>
    <p class="muted" data-part="message" role="status"></p>
    <div class="row"><button type="button" class="btn ghost" data-part="pick">Pilih gambar</button><button type="button" class="textlink" data-part="clear">Hapus dan ulangi</button></div>
    <input type="file" accept="image/jpeg,image/png,image/webp" hidden>`;
  const find = <T extends HTMLElement>(name: string) => element.querySelector<T>(`[data-part=${name}]`)!;
  const canvas = element.querySelector('canvas')!, file = element.querySelector('input')!, message = find('message');
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.lineWidth = 6; context.lineCap = context.lineJoin = 'round'; context.strokeStyle = '#111';

  find('pick').addEventListener('click', () => file.click());
  find('clear').addEventListener('click', () => { context.clearRect(0, 0, WIDTH, HEIGHT); message.textContent = ''; });
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    file.value = ''; // supaya berkas yang sama bisa dipilih lagi
    if (!chosen) return;
    const image = new Image();
    image.src = URL.createObjectURL(chosen);
    try { await image.decode(); } catch { message.textContent = 'Gambar ini tidak bisa dibuka. Pakai berkas JPG, PNG, atau WebP.'; return; }
    finally { URL.revokeObjectURL(image.src); }
    const shrink = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
    const photo = blank(image.naturalWidth * shrink, image.naturalHeight * shrink);
    photo.getContext('2d')!.drawImage(image, 0, 0, photo.width, photo.height);
    const signature = ink(photo);
    if (!signature) { message.textContent = 'Tanda tangannya tidak terbaca. Pakai tinta gelap di kertas putih polos.'; return; }
    const scale = Math.min((WIDTH - 60) / signature.width, (HEIGHT - 40) / signature.height);
    const w = signature.width * scale, h = signature.height * scale;
    context.clearRect(0, 0, WIDTH, HEIGHT);
    context.drawImage(signature, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    message.textContent = 'Latar kertasnya sudah dibuang. Pastikan yang tampil hanya tanda tanganmu.';
  });

  const at = (event: PointerEvent): [number, number] => { const box = canvas.getBoundingClientRect(); return [(event.clientX - box.left) * WIDTH / box.width, (event.clientY - box.top) * HEIGHT / box.height]; };
  let last: [number, number] | null = null;
  canvas.addEventListener('pointerdown', event => { canvas.setPointerCapture(event.pointerId); last = at(event); });
  canvas.addEventListener('pointermove', event => {
    if (!last || !canvas.hasPointerCapture(event.pointerId)) return;
    const next = at(event);
    context.beginPath(); context.moveTo(...last); context.lineTo(...next); context.stroke();
    last = next;
  });
  for (const name of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(name, () => { last = null; });

  return {
    element,
    value() {
      const signature = ink(canvas);
      if (!signature) throw new Error('Gambar tanda tanganmu dulu, atau pilih gambarnya.');
      const url = signature.toDataURL('image/png');
      if (url.length > 200_000) throw new Error('Gambar tanda tangannya terlalu rumit. Coba foto yang lebih bersih.');
      return url;
    },
  };
}
