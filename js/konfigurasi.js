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
 * domainEmailNik: login operator memakai NIK; di Supabase Auth akunnya dibuat dengan email
 * <nik>@<domainEmailNik>, mis. o01@pabrik.local, dan PIN sebagai kata sandi (minimal 6 digit).
 */
window.KONFIGURASI = Object.freeze({
  supabaseUrl: '',
  supabaseAnonKey: '',
  domainEmailNik: 'pabrik.local',
});
