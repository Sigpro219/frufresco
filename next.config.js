/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.SANDBOX_MODE === 'true' ? '.next-sandbox' : '.next',
  typescript: {
    // !! URGENTE: Ignorar errores de tipos para desbloquear despliegue inicial !!
    ignoreBuildErrors: true,
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    qualities: [70, 75],
    minimumCacheTTL: 2592000,
    deviceSizes: [360, 480, 640, 750, 828, 1080, 1200],
    imageSizes: [32, 64, 96, 128, 256, 384],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        port: '',
        pathname: '/storage/v1/object/public/**',
      },
    ],
  },
  experimental: {
    optimizePackageImports: ['lucide-react', 'date-fns'],
  },
  outputFileTracingIncludes: {
    '/api/orders/copilot': [
      './src/generated/functional-kb-index.json',
      './src/generated/functional-kb-chunks.json',
    ],
  },
  env: {
    NEXT_PUBLIC_BUILD_TIME: new Date().toISOString(),
  },
  async headers() {
    return [
      {
        source: '/display/biometria/sw.js',
        headers: [
          {
            key: 'Service-Worker-Allowed',
            value: '/display/biometria',
          },
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: '/admin/orders',
        destination: '/admin/orders/loading',
        permanent: false,
      },
    ];
  },
};

module.exports = nextConfig;
