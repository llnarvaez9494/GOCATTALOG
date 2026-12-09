import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Los paquetes del monorepo se consumen como fuente TypeScript (sin paso de build propio).
  transpilePackages: ['@gocattalog/domain', '@gocattalog/db', '@gocattalog/ui'],
  // PGlite (solo modo demo local, GOCATTALOG_DEMO=1) carga WASM: se deja fuera del bundle.
  serverExternalPackages: ['@electric-sql/pglite', '@electric-sql/pglite-pgvector'],
};

export default nextConfig;
