import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Los paquetes del monorepo se consumen como fuente TypeScript (sin paso de build propio).
  transpilePackages: [
    '@gocattalog/domain',
    '@gocattalog/db',
    '@gocattalog/ui',
    '@gocattalog/ai-provider',
    '@gocattalog/catalog-import',
  ],
  // PGlite (solo modo demo local, GOCATTALOG_DEMO=1) carga WASM: se deja fuera del bundle.
  // Importación de catálogos (Prompt 08): lectores de Excel/PDF, cola y SDK de Claude se cargan
  // desde node_modules en el servidor (no se empaquetan).
  serverExternalPackages: [
    '@electric-sql/pglite',
    '@electric-sql/pglite-pgvector',
    'exceljs',
    'unpdf',
    'papaparse',
    'bullmq',
    'ioredis',
    '@anthropic-ai/sdk',
  ],
};

export default nextConfig;
