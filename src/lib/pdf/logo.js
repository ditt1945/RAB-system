// Ambil logo perusahaan untuk kop PDF dengan aman.
// URL berasal dari pengguna, jadi dibatasi: hanya https ke alamat publik, maksimal 1 MB,
// hanya PNG/JPEG, dan batas waktu 4 detik. Gagal = PDF tetap dibuat tanpa logo.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { prisma } from '@/lib/prisma';

const MAX_BYTES = 1024 * 1024;
const LOCAL_NAME = /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i;

/** IP yang tidak boleh dihubungi server: loopback, jaringan privat, link-local, dll. */
export function isPrivateIp(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateIp(v6.slice(7));
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith('ff');
}

/** Baca body sampai batas byte; lebih dari itu dibatalkan (tidak menunggu seluruh file). */
async function readLimited(res) {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return size > 0 ? Buffer.concat(chunks) : null;
}

export async function fetchLogo(logoUrl) {
  if (!logoUrl) return null;
  let url;
  try {
    url = new URL(logoUrl);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // Tolak alamat IP langsung dan nama host lokal
  if (url.protocol !== 'https:' || isIP(host) || LOCAL_NAME.test(host)) return null;

  try {
    // Nama domain bisa saja mengarah ke jaringan internal (mis. 127.0.0.1.nip.io), jadi hasil DNS ikut dicek
    const addresses = await lookup(host, { all: true });
    if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) return null;

    const res = await fetch(url, { signal: AbortSignal.timeout(4000), redirect: 'error' });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !/^image\/(png|jpe?g)/i.test(type)) return null;
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) return null;
    return await readLimited(res);
  } catch {
    return null;
  }
}

/** Logo untuk kop PDF: file yang diunggah lebih dulu, lalu URL. null = PDF dibuat tanpa logo. */
export async function loadCompanyLogo(ownerId, company) {
  if (company?.logoUpdatedAt && ownerId != null) {
    const row = await prisma.companySettings.findUnique({ where: { ownerId: BigInt(ownerId) }, select: { logoData: true } });
    if (row?.logoData) return Buffer.from(row.logoData);
  }
  return fetchLogo(company?.logoUrl);
}
