// Kelas yang mau dibeli, diingat di tab ini selama pengguna masuk lewat Google.
// Sengaja tidak lewat alamat halaman, supaya tautan dari orang lain tidak bisa membuat pesanan.
const KEY = 'padepokan-beli', MAX_AGE = 15 * 60_000;
interface Wish { id: string; at: number; asked?: boolean }

const save = (wish: Wish) => { try { sessionStorage.setItem(KEY, JSON.stringify(wish)); } catch { /* tanpa penyimpanan, pengguna klik Daftar sekali lagi */ } };
export const wantToBuy = (id: string, asked = false) => save({ id, at: Date.now(), asked });
export function wish(): Wish | null {
  try {
    const found: Wish | null = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    return found && Date.now() - found.at < MAX_AGE ? found : null;
  } catch { return null; }
}
export const forgetWish = () => { try { sessionStorage.removeItem(KEY); } catch { /* tidak ada yang tersimpan */ } };
