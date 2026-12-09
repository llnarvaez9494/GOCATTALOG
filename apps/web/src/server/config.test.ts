import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * Turbo corre en modo de entorno estricto: una variable que no esté declarada para `dev`
 * no llega al servidor de Next. Si falta NEXT_PUBLIC_APP_URL, el enlace de verificación
 * de correo cae en la Site URL de Supabase en vez de /auth/callback.
 */
describe('turbo.json: variables del servidor disponibles en `turbo dev`', () => {
  const turbo = JSON.parse(
    readFileSync(new URL('../../../../turbo.json', import.meta.url), 'utf8'),
  ) as { tasks: { dev: { passThroughEnv?: string[] } } };

  it.each([
    'NEXT_PUBLIC_APP_URL',
    'DATABASE_URL',
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'AUTH_HASH_SECRET',
    'CLIENT_IP_SOURCE',
    'TRUSTED_PROXY_HOPS',
  ])('%s', (name) => {
    expect(turbo.tasks.dev.passThroughEnv).toContain(name);
  });
});
