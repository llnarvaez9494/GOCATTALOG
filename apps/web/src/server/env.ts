import { z } from 'zod';

/**
 * Variables de entorno del servidor. Se leen de forma PEREZOSA (al primer request), nunca al
 * importar el módulo: así `next build` no necesita secretos y los tests no tocan Supabase.
 */
const serverEnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  SUPABASE_URL: z.url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  /** Secreto para seudonimizar IPs y correos (HMAC). Mínimo 32 caracteres. */
  AUTH_HASH_SECRET: z.string().min(32),
  /** URL pública de la app; destino del enlace de verificación de correo. */
  NEXT_PUBLIC_APP_URL: z.url().optional(),
  /** Correo saliente (Prompt 09.5). Sin ellos, los correos quedan encolados en email_outbox. */
  RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(3).optional(),
  /** "1" = habilita el pago SIMULADO de la compra directa (Prompt 21). Sin él, no hay compra. */
  PAYMENTS_SIMULATED: z.enum(['0', '1']).optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    // Solo los nombres de las variables: nunca sus valores.
    const missing = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Variables de entorno del servidor inválidas o faltantes: ${missing}`);
  }
  cached = parsed.data;
  return cached;
}
