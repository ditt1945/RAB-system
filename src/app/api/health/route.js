import { NextResponse } from 'next/server';

// Cek hidup untuk hosting/monitoring. Sengaja tidak menyebut framework atau jenis database.
export function GET() {
  return NextResponse.json({ status: 'ok' });
}
