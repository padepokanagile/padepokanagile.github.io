// Satu-satunya pintu halaman kelas ke backend: Supabase kalau PUBLIC_SUPABASE_URL diisi, kalau tidak backend lokal.
import * as local from './local';
import * as supabase from './supabase';

export const {
  getState, login, loginGoogle, logout, updateProfile, saveWhatsapp, createTraining, updateTraining, createClass,
  setClassStatus, buy, cancelOrder, markPaid, resolveEvent, simulatePayment, uploadBanner, removeBanner,
  saveAttendance, hideCertificate, saveTestimonial, setTestimonialStatus, submitSignature, reviewSignature,
} = import.meta.env.PUBLIC_SUPABASE_URL ? supabase : local as unknown as typeof supabase;
