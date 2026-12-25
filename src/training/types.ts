export interface User { id: string; email: string; full_name: string; is_admin: number; avatar_url: string | null; headline: string | null; bio: string | null; linkedin_url: string | null; whatsapp: string | null }
export interface Training { id: string; slug: string; title: string; description: string; duration_minutes: number; price_idr: number; sale_price_idr: number | null; sale_ends_at: string | null; lynk_url: string | null; lynk_title: string | null; banner_url: string | null; is_published: number; owner_id: string }
export interface Class { id: string; training_id: string; teacher_id: string; teacher_name: string; teacher_avatar: string | null; teacher_headline: string | null; teacher_bio: string | null; teacher_linkedin: string | null; starts_at: string; capacity: number; status: 'pending' | 'open' | 'cancelled'; meeting_url: string | null; paid: number }
export interface Order { id: string; class_id: string; buyer_id: string; buyer_name: string; buyer_avatar: string | null; buyer_email: string; buyer_whatsapp: string | null; amount_idr: number; status: 'pending' | 'paid'; paid_at: string | null; lynk_ref_id: string | null; created_at: string }
export interface PaymentEvent { id: string; email: string; item_titles: string[]; grand_total: number | null; ref_id: string; created_at: string }
export interface Certificate { id: string; serial_no: number; class_id: string | null; user_id: string; recipient_name: string; training_title: string; duration_minutes: number; held_at: string; teacher_name: string; owner_name: string | null; comment: string | null; is_hidden: boolean | number; issued_at: string }
export interface Attendance { user_id: string; attended: boolean; comment: string }
export interface PublicCertificate extends Omit<Certificate, 'class_id' | 'user_id' | 'is_hidden'> { profile_id: string | null; teacher_signature?: string | null; owner_signature?: string | null }
export interface PublicProfile { full_name: string; avatar_url: string | null; headline: string | null; bio: string | null; linkedin_url: string | null; certificates: Pick<Certificate, 'id' | 'training_title' | 'held_at' | 'teacher_name'>[] }
export type About = 'class' | 'teacher';
export interface Testimonial { about: About; body: string; name: string; avatar_url: string | null; headline: string | null; training_title: string; training_id: string | null; teacher_id: string | null; teacher_name: string }
export interface TrainingPage extends Pick<Training, 'id' | 'slug' | 'title' | 'description' | 'duration_minutes' | 'price_idr' | 'sale_price_idr' | 'sale_ends_at' | 'banner_url'> {
  owner_id: string; owner: { full_name: string; avatar_url: string | null; headline: string | null };
  classes: { id: string; starts_at: string; capacity: number; paid: number; teacher_id: string; teacher: { full_name: string; avatar_url: string | null; headline: string | null } }[];
}
export interface Review { certificate_id: string; about: About; body: string; status: 'pending' | 'approved' | 'rejected' }
// image: disetujui dan tercetak di sertifikat. draft: menunggu diperiksa admin. Pengguna biasa hanya menerima miliknya sendiri.
export interface Signature { user_id: string; image: string | null; draft: string | null; rejected: boolean | number; submitted_at: string }
export interface State { user: User | null; trainings: Training[]; classes: Class[]; orders: Order[]; certificates: Certificate[]; testimonials: Testimonial[]; reviews: Review[]; signatures: Signature[]; events: PaymentEvent[]; people: Pick<User, 'id' | 'full_name'>[]; local: boolean }
