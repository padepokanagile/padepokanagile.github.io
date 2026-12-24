// Harga training, dengan atau tanpa diskon. Dipakai juga saat build, jadi tidak boleh menyentuh DOM.
import type { Training } from './types';

type Price = Pick<Training, 'price_idr' | 'sale_price_idr' | 'sale_ends_at'>;
export const rupiah = (n: number) => 'Rp' + n.toLocaleString('id-ID');
export const onSale = (t: Price) => t.sale_price_idr != null && (!t.sale_ends_at || new Date(t.sale_ends_at) > new Date());
// Sama dengan price_now di migrasi Supabase, yang menentukan nilai pesanan.
export const priceNow = (t: Price) => onSale(t) ? t.sale_price_idr! : t.price_idr;
// Harga normal yang dicoret, diikuti besar diskonnya. Kosong kalau tidak sedang diskon.
export const slashed = (t: Price) => onSale(t) ? `<del>${rupiah(t.price_idr)}</del> <em class="off">-${Math.floor((1 - t.sale_price_idr! / t.price_idr) * 100 + 1e-9)}%</em>` : '';
const day = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
export const saleEnd = (t: Price) => onSale(t) && t.sale_ends_at ? `diskon sampai ${day.format(new Date(t.sale_ends_at))} WIB` : '';
