// Nomor WhatsApp disimpan sebagai angka saja dengan kode negara, misalnya 6281234567890.
// Bentuk akhirnya sama dengan pemeriksaan tabel contacts (migrasi Supabase) dan server/local.mjs.
export function normalizeWhatsapp(value: string): string {
  const plain = value.trim().replace(/[\s().-]/g, '');
  let digits = plain.replace(/^(\+|00)/, '');
  if (digits === plain && /^0/.test(digits)) digits = '62' + digits.slice(1);
  else if (digits === plain && /^8/.test(digits)) digits = '62' + digits;
  digits = digits.replace(/^620/, '62'); // +62 0812... juga sering ditulis orang
  if (!/^[1-9]\d{7,14}$/.test(digits) || (digits.startsWith('62') && !/^62[2-9]\d{7,11}$/.test(digits))) {
    throw new Error('Nomor WhatsApp-nya belum benar. Contoh: 0812 3456 7890. Untuk nomor luar negeri, awali dengan + dan kode negaranya.');
  }
  return digits;
}
export const showWhatsapp = (digits: string) => digits.startsWith('62') ? `+62 ${digits.slice(2, 5)}-${digits.slice(5, 9)}-${digits.slice(9)}`.replace(/-$/, '') : '+' + digits;
