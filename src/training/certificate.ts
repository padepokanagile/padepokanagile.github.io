// Sertifikat digambar sebagai SVG (A4 mendatar) mengikuti templat Canva "Sertifikat Partisipasi",
// dipakai untuk tampilan di halaman dan untuk PDF.
import { encode } from 'uqr';
import montserrat600 from '@fontsource/montserrat/files/montserrat-latin-600-normal.woff2?url';
import montserrat700 from '@fontsource/montserrat/files/montserrat-latin-700-normal.woff2?url';
import lato400 from '@fontsource/lato/files/lato-latin-400-normal.woff2?url';
import lato700 from '@fontsource/lato/files/lato-latin-700-normal.woff2?url';
import headSignature from './ttd-harindra.png?url';
import { esc, longDate } from './public';
import type { PublicCertificate } from './types';

const W = 1123, H = 794, BODY = 'Lato, Arial, sans-serif', HEAD = 'Montserrat, Arial, sans-serif';
const NAVY = '#1d4999', BLUE = '#3463b5', PALE = '#9db9f0', INK = '#283652';
const LEFT = 190, TEXT = 744; // tepi kiri dan lebar kolom teks
const pen = document.createElement('canvas').getContext('2d')!;
const width = (text: string, size: number, font = '400 ' + BODY) => { const at = font.indexOf(' '); pen.font = `${font.slice(0, at)} ${size}px ${font.slice(at + 1)}`; return pen.measureText(text).width; };
const clean = (text: string | null) => (text ?? '').replace(/[\x00-\x1f\s]+/g, ' ').trim();

function wrap(text: string, size: number, max: number, font?: string): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of clean(text).split(' ')) {
    if (line && width(line + ' ' + word, size, font) <= max) { line += ' ' + word; continue; }
    if (line) lines.push(line);
    // Kata yang lebih panjang dari satu baris dipotong paksa.
    while (width(word, size, font) > max) {
      const letters = [...word];
      let n = letters.length - 1;
      while (n > 1 && width(letters.slice(0, n).join(''), size, font) > max) n--;
      lines.push(letters.slice(0, n).join(''));
      word = letters.slice(n).join('');
    }
    line = word;
  }
  return line ? [...lines, line] : lines;
}
// Ukuran huruf terbesar yang membuat teksnya muat dalam sekian baris.
function fit(text: string, size: number, min: number, max: number, rows: number, font?: string) {
  while (size > min && wrap(text, size, max, font).length > rows) size--;
  return { size, lines: wrap(text, size, max, font) };
}


const asset = (url: string) => fetch(url).then(r => { if (!r.ok) throw new Error(url + ': ' + r.status); return r; });

// Hurufnya ditanam di dalam SVG, karena gambar SVG tidak bisa memuat berkas lain saat dijadikan PDF.
let fonts: Promise<string> | undefined;
const loadFonts = () => fonts ??= Promise.all(([['Montserrat', 600, montserrat600], ['Montserrat', 700, montserrat700], ['Lato', 400, lato400], ['Lato', 700, lato700]] as const).map(async ([family, weight, url]) => {
  const data = await (await asset(url)).arrayBuffer();
  document.fonts.add(await new FontFace(family, data, { weight: String(weight) }).load());
  let binary = '';
  for (const byte of new Uint8Array(data)) binary += String.fromCharCode(byte);
  return `@font-face{font-family:${family};font-weight:${weight};src:url(data:font/woff2;base64,${btoa(binary)})}`;
})).then(rules => rules.join('')).catch(error => { console.error(error); return ''; }); // tanpa huruf ini, dipakai Arial

let logo: Promise<string> | undefined;
const loadLogo = () => logo ??= asset('/logo.svg').then(r => r.text()).then(svg => svg.slice(svg.indexOf('<svg'))
  .replace(/ width="[^"]*"/, ' x="22" y="62" width="106"').replace(/ height="[^"]*"/, ' height="108"')).catch(error => { console.error(error); return ''; });

// Gambar tanda tangan juga ditanam, dengan alasan yang sama. Kalau gagal dimuat, kolomnya kosong.
let head: Promise<string> | undefined;
const loadHead = () => head ??= asset(headSignature).then(r => r.blob()).then(blob => new Promise<string>((done, failed) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result));
  reader.onerror = () => failed(reader.error);
  reader.readAsDataURL(blob);
})).catch(error => { console.error(error); return ''; });

const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
// Contoh: 001/PA-KLS/XII/2026, dengan bulan dan tahun kelasnya (WIB).
export function certificateNumber(c: PublicCertificate) {
  const [year, month] = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Jakarta' }).format(new Date(c.held_at)).split('-');
  return `${String(c.serial_no).padStart(3, '0')}/PA-KLS/${roman[Number(month) - 1]}/${year}`;
}

function qr(url: string, x: number, y: number, size: number) {
  const { data, size: n } = encode(url, { ecc: 'M', border: 0 });
  const path = data.flatMap((row, r) => row.map((on, c) => on ? `M${c} ${r}h1v1h-1z` : '')).join('');
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path d="${path}" fill="${NAVY}"/></svg>`;
}

// Penanda tangan tetap di setiap sertifikat.
const HEAD_SIGNER = 'Harindra W Pradhana', HEAD_ROLE = 'Padepokan Agile';
// Tiga nama, atau dua kalau Product Owner training juga pengajar kelasnya (owner_name kosong).
type Signer = [name: string, role: string, signature: string | null | undefined];
function signers(c: PublicCertificate, headImage: string): Signer[] {
  const teacher = (role: string): Signer => [c.teacher_name, role, c.teacher_signature];
  return [[HEAD_SIGNER, HEAD_ROLE, headImage], ...(c.owner_name ? [[c.owner_name, 'Product Owner', c.owner_signature] as Signer, teacher('Fasilitator')] : [teacher('Product Owner & Fasilitator')])];
}

export async function certificateSvg(c: PublicCertificate, url: string): Promise<string> {
  const [css, mark, headImage] = await Promise.all([loadFonts(), loadLogo(), loadHead()]);
  const text = (y: number, size: number, value: string, color: string, font = BODY, weight = 400, x = LEFT, more = '') =>
    `<text x="${x}" y="${y}" font-size="${size}" font-family="${font}" font-weight="${weight}" fill="${color}" ${more}>${esc(value)}</text>`;
  let name = fit(c.recipient_name, 57, 30, TEXT, 1, '700 ' + HEAD);
  if (name.lines.length > 1) name = fit(c.recipient_name, 27, 12, TEXT, 2, '700 ' + HEAD);
  const title = fit('Telah mengikuti Kelas ' + c.training_title, 27, 17, TEXT, 2, '600 ' + HEAD);
  const comment = c.comment ? fit(`“${c.comment.trim()}”`, 18, 15, TEXT, 4) : null;
  const people = signers(c, headImage);
  const gap = 24, column = Math.min(290, (741 - gap * (people.length - 1)) / people.length);
  const signatures = (room: number) => people.map(([who, role, image], i) => {
    const x = 193 + i * (column + (people.length === 2 ? 60 : gap));
    let label = fit(who, 17, 14, column, 1, '700 ' + HEAD);
    if (label.lines.length > 1) label = fit(who, 14, 9, column, 2, '700 ' + HEAD);
    const last = 667 + (label.lines.length - 1) * (label.size + 3);
    const drawn = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image ?? '') ? `<image x="${x + 8}" y="${647 - room}" width="${Math.min(column - 16, 190)}" height="${room}" preserveAspectRatio="xMinYMax meet" href="${image}"/>` : '';
    // Ujung bawah tanda tangan sedikit melewati garis, seperti ditulis di atasnya.
    return `<path d="M${x} 641h${column}" stroke="${NAVY}" stroke-width="2"/>` + drawn + label.lines.map((line, n) => text(667 + n * (label.size + 3), label.size, line, NAVY, HEAD, 700, x)).join('')
      + text(last + 24, 16, role, BLUE, BODY, 400, x);
  }).join('');

  let y = 337;
  const middle: string[] = [];
  title.lines.forEach((line, i) => { if (i) y += title.size + 6; middle.push(text(y, title.size, line, NAVY, HEAD, 600)); });
  y += 32; middle.push(text(y, 18, `Kelas online, ${c.duration_minutes} menit`, INK));
  if (comment) {
    y += 32; middle.push(text(y, 14, 'Catatan dari fasilitator', BLUE, BODY, 700));
    comment.lines.forEach((line, i) => { y += comment.size + (i ? 5 : 6); middle.push(text(y, comment.size, line, INK)); });
  }
  y = Math.max(488, y + 34);
  middle.push(text(y, 19, longDate(c.held_at), BLUE, BODY, 700), text(y + 25, 16.5, 'Nomor: ' + certificateNumber(c), INK));

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <style>${css}</style>
    <defs><linearGradient id="ribbon" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f5eab5"/><stop offset=".45" stop-color="#dfbd35"/><stop offset="1" stop-color="#c7a214"/></linearGradient></defs>
    <rect width="${W}" height="${H}" fill="#fff"/>
    <rect y="32" width="150" height="730" fill="#ecf3ff"/><rect x="150" y="32" width="3" height="730" fill="${PALE}"/>
    <rect y="25" width="${W}" height="9" fill="#6390dd"/><rect width="${W}" height="25" fill="${NAVY}"/>
    <path d="M1013 0h62v222l-31-31-31 31z" fill="url(#ribbon)"/>
    ${mark}
    ${text(77, 15.5, 'PADEPOKAN AGILE', BLUE, BODY, 700, LEFT, 'letter-spacing="3"')}
    ${text(137, 47, 'SERTIFIKAT PARTISIPASI', NAVY, HEAD, 700, LEFT, 'letter-spacing=".5"')}
    <path d="M193 160h741" stroke="${PALE}" stroke-width="2"/>
    ${text(196, 19, 'Diberikan kepada', BLUE)}
    ${name.lines.map((line, i) => text(266 - (name.lines.length - 1 - i) * (name.size + 3), name.size, line, NAVY, HEAD, 700)).join('')}
    <path d="M193 290h741" stroke="${NAVY}" stroke-width="2"/>
    ${middle.join('')}
    ${signatures(Math.min(88, 647 - (y + 25) - 10))}
    ${text(740, 13.2, 'Sertifikat partisipasi ini menyatakan kehadiran dan keikutsertaan, bukan sertifikasi kompetensi.', '#5a6b87')}
    ${qr(url, 945, 587, 145)}
    <rect y="762" width="${W}" height="32" fill="${NAVY}"/>
    ${text(783, 13.5, 'padepokanagile.id', '#fff', BODY, 400, 1085, 'letter-spacing="1.4" text-anchor="end"')}
  </svg>`;
}

// PDF satu halaman berisi gambar sertifikatnya, dengan kode QR yang juga bisa diklik.
export async function certificatePdf(svg: string, title: string, url: string): Promise<Blob> {
  const image = new Image();
  const source = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  image.src = source; await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = W * 3; canvas.height = H * 3;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  // Safari baru memakai huruf yang ditanam setelah gambarnya sempat digambar sekali.
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  await new Promise(done => setTimeout(done, 150));
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(source);
  const jpeg = await new Promise<Blob>((done, failed) => canvas.toBlob(blob => blob ? done(blob) : failed(new Error('Gambar sertifikat gagal dibuat.')), 'image/jpeg', 0.92));

  const pw = 841.89, ph = 595.28, k = pw / W;
  const hex = 'FEFF' + [...Array(title.length).keys()].map(i => title.charCodeAt(i).toString(16).padStart(4, '0')).join('');
  const content = `q ${pw} 0 0 ${ph} 0 0 cm /I Do Q`;
  const objects: BlobPart[][] = [
    ['<</Type/Catalog/Pages 2 0 R/Lang(id)>>'],
    ['<</Type/Pages/Kids[3 0 R]/Count 1>>'],
    [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${pw} ${ph}]/Resources<</XObject<</I 4 0 R>>>>/Contents 5 0 R/Annots[6 0 R]>>`],
    [`<</Type/XObject/Subtype/Image/Width ${canvas.width}/Height ${canvas.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.size}>>\nstream\n`, jpeg, '\nendstream'],
    [`<</Length ${content.length}>>\nstream\n${content}\nendstream`],
    [`<</Type/Annot/Subtype/Link/Border[0 0 0]/Rect[${[945 * k, ph - 732 * k, 1090 * k, ph - 587 * k].map(n => n.toFixed(2)).join(' ')}]/A<</S/URI/URI(${encodeURI(url).replace(/[()\\]/g, '\\$&')})>>>>`],
    [`<</Title<${hex}>>>`],
  ];
  const parts: BlobPart[] = ['%PDF-1.4\n'];
  const size = () => new Blob(parts).size;
  const offsets = objects.map((object, i) => { const at = size(); parts.push(`${i + 1} 0 obj\n`, ...object, '\nendobj\n'); return at; });
  const xref = size();
  parts.push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(at => String(at).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${objects.length + 1}/Root 1 0 R/Info 7 0 R>>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
