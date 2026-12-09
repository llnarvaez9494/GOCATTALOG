import { defineConfig } from 'drizzle-kit';

/**
 * drizzle-kit solo GENERA el SQL "up" (`pnpm db:generate`). Las migraciones se aplican
 * y revierten con el runner propio (src/migrate), que exige un "down" por cada "up".
 * Nunca usar `drizzle-kit push` ni `drizzle-kit migrate` contra Supabase.
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  strict: true,
  verbose: false,
});
