import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  async rewrites() {
    const apiOrigin = process.env.INTERNAL_API_ORIGIN || 'http://127.0.0.1:4000';
    return [
      {
        source: '/uploads/:path*',
        destination: `${apiOrigin}/uploads/:path*`,
      },
      {
        source: '/api/docs',
        destination: `${apiOrigin}/api/docs`,
      },
      {
        source: '/api/docs/:path*',
        destination: `${apiOrigin}/api/docs/:path*`,
      },
    ];
  },
};

export default nextConfig;
