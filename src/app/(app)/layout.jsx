import { requirePageUser } from '@/lib/auth';
import AppFrame from '@/components/AppFrame';

// Satu kerangka untuk semua halaman setelah login: sidebar tidak dimuat ulang saat pindah halaman.
export default async function AppLayout({ children }) {
  const user = await requirePageUser();
  // Hanya data yang dibutuhkan sidebar yang dikirim ke client (id BigInt tidak bisa diserialisasi)
  return <AppFrame user={{ name: user.name, email: user.email, role: user.role }}>{children}</AppFrame>;
}
