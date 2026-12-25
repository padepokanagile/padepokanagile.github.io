// Pendaftaran tetap dibuka sebentar setelah kelas mulai, untuk yang telat. Dipakai juga saat build, jadi tidak boleh menyentuh DOM.
// Sama dengan batas di prepare_order dan aturan insert pesanan (migrasi Supabase), dan LATE_MINUTES di server/local.mjs.
const LATE_MINUTES = 10;
// Kelas yang mulai setelah waktu ini masih bisa didaftar.
export const registrationCutoff = () => new Date(Date.now() - LATE_MINUTES * 60000).toISOString();
export const canRegister = (startsAt: string) => new Date(startsAt) > new Date(registrationCutoff());
const time = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
// Kosong kalau kelasnya belum mulai atau pendaftarannya sudah tutup.
export const lateNote = (startsAt: string) => new Date(startsAt) <= new Date() && canRegister(startsAt)
  ? `Sudah mulai, masih bisa daftar sampai ${time.format(new Date(new Date(startsAt).getTime() + LATE_MINUTES * 60000))} WIB` : '';
