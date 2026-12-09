import { APP_NAME } from '@gocattalog/domain';

export default function HomePage() {
  return (
    <main className="p-8">
      <h1 className="text-2xl font-semibold text-brand-900">{APP_NAME}</h1>
      <p>Monorepo inicializado. API de salud: /api/trpc/health</p>
    </main>
  );
}
