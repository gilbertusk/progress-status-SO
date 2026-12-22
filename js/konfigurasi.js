/*
 * Konfigurasi sambungan Supabase.
 *
 * Kosongkan supabaseUrl & supabaseAnonKey  -> mode DEMO (data contoh di browser).
 * Isi keduanya                              -> mode SUPABASE (login NIK + PIN, data bersama, realtime).
 *
 * Ambil nilainya di dashboard Supabase: Project Settings → API.
 *   supabaseUrl      = Project URL, mis. https://abcdefgh.supabase.co
 *   supabaseAnonKey  = kunci "anon" / "publishable". Aman dipakai di browser karena akses dijaga RLS.
 * JANGAN PERNAH menaruh kunci "service_role" / "secret" di sini.
 *
 * domainEmailNik: login memakai NIK; di Supabase Auth akunnya dibuat dengan email
 * <nik>@<domainEmailNik>, mis. t01@pabrik.local, dan PIN sebagai kata sandi (minimal 6 digit).
 *
 * alamatAplikasi: alamat tetap aplikasi yang dicetak di QR, mis. https://jo.perusahaan.com/
 * Kosong = memakai alamat halaman saat slip dicetak. QR yang sudah dicetak tidak ikut berubah.
 */
window.KONFIGURASI = Object.freeze({
  supabaseUrl: '',
  supabaseAnonKey: '',
  domainEmailNik: 'pabrik.local',
  alamatAplikasi: '',
});
