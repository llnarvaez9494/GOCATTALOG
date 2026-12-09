import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Los paquetes del monorepo se consumen como fuente TypeScript (sin paso de build propio).
  transpilePackages: ['@gocattalog/domain', '@gocattalog/db', '@gocattalog/ui'],
};

export default nextConfig;
