import { createHash } from 'node:crypto';

import { lt, schema, sql, type AppDatabase } from '@gocattalog/db';

const { authRateLimits } = schema;

export interface RateLimitRule {
  /** Identificador estable de la regla (forma parte de la clave). */
  name: string;
  limit: number;
  windowMs: number;
}

const MINUTE = 60_000;

/** Límites de los endpoints de auth (protección contra fuerza bruta y abuso). */
export const AUTH_RATE_LIMITS = {
  signInPerEmail: { name: 'signin:email', limit: 5, windowMs: 15 * MINUTE },
  signInPerIp: { name: 'signin:ip', limit: 20, windowMs: 15 * MINUTE },
  signUpPerIp: { name: 'signup:ip', limit: 5, windowMs: 60 * MINUTE },
  verificationPerEmail: { name: 'verify:email', limit: 3, windowMs: 60 * MINUTE },
  verificationPerIp: { name: 'verify:ip', limit: 10, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

export interface RateLimitResult {
  allowed: boolean;
  hits: number;
  remaining: number;
  retryAfterSeconds: number;
}

/** Clave seudonimizada: nunca guardamos el email ni la IP en claro. */
export const rateLimitKey = (rule: RateLimitRule, subject: string) =>
  createHash('sha256').update(`${rule.name}:${subject.toLowerCase()}`).digest('hex');

/**
 * Registra un intento y dice si está dentro del límite. Ventana fija por clave, en una sola
 * sentencia atómica (INSERT … ON CONFLICT DO UPDATE): segura con varias instancias en
 * paralelo. Si la base falla, la excepción sube y el request falla (fail closed).
 */
export async function hitRateLimit(
  db: AppDatabase,
  rule: RateLimitRule,
  subject: string,
  now: Date,
): Promise<RateLimitResult> {
  const key = rateLimitKey(rule, subject);
  const nowIso = now.toISOString();
  const cutoffIso = new Date(now.getTime() - rule.windowMs).toISOString();
  const expiresIso = new Date(now.getTime() + rule.windowMs).toISOString();
  const windowExpired = sql`${authRateLimits.windowStart} <= ${cutoffIso}::timestamptz`;

  const [row] = await db
    .insert(authRateLimits)
    .values({ key, windowStart: now, hits: 1, expiresAt: new Date(expiresIso) })
    .onConflictDoUpdate({
      target: authRateLimits.key,
      set: {
        hits: sql`case when ${windowExpired} then 1 else ${authRateLimits.hits} + 1 end`,
        windowStart: sql`case when ${windowExpired} then ${nowIso}::timestamptz else ${authRateLimits.windowStart} end`,
        expiresAt: sql`case when ${windowExpired} then ${expiresIso}::timestamptz else ${authRateLimits.expiresAt} end`,
      },
    })
    .returning({ hits: authRateLimits.hits, windowStart: authRateLimits.windowStart });

  if (!row) throw new Error('Rate limit: el upsert no devolvió fila');
  const resetAt = row.windowStart.getTime() + rule.windowMs;
  return {
    allowed: row.hits <= rule.limit,
    hits: row.hits,
    remaining: Math.max(0, rule.limit - row.hits),
    retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now.getTime()) / 1000)),
  };
}

/** Limpieza de ventanas vencidas (para una tarea programada; la tabla no crece sin fin). */
export async function pruneExpiredRateLimits(db: AppDatabase, now: Date): Promise<void> {
  await db.delete(authRateLimits).where(lt(authRateLimits.expiresAt, now));
}
