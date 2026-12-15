/** @type {import('next').NextConfig} */
const nextConfig = {
  // pdfkit membaca file font bawaan dari node_modules, jadi jangan di-bundle; exceljs juga dipakai apa adanya
  serverExternalPackages: ['pdfkit', 'exceljs'],
  // Indikator dev Next.js di pojok bawah disembunyikan supaya tidak menutupi tampilan saat demo
  devIndicators: false,
  poweredByHeader: false,
  // Header keamanan: halaman tidak boleh ditampilkan di dalam iframe situs lain (clickjacking)
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
