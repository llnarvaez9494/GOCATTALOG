import { eq, lt, schema, sql, type AppDatabase } from '@gocattalog/db';

import { pseudonymize } from './pseudonym';

const { authRateLimits } = schema;

export interface RateLimitRule {
  /** Identificador estable de la regla (forma parte de la clave). */
  name: string;
  limit: number;
  windowMs: number;
}

const MINUTE = 60_000;

/**
 * Límites de los endpoints de auth (protección contra fuerza bruta y abuso).
 *
 * Login, sin bloqueo dirigido de cuentas:
 *  - signInPerIp: todos los intentos de una IP (frena el credential stuffing).
 *  - signInFailuresPerEmailIp: fallos de UN correo desde UNA IP. Es el límite fino: el
 *    atacante solo se bloquea a sí mismo; la víctima entra desde su IP sin problema.
 *  - signInFailuresPerEmail: tope alto de fallos de un correo desde cualquier IP (ataque
 *    distribuido). Bloqueo temporal, nunca permanente: se libera al cerrar la ventana.
 * Las dos reglas de fallos se REINICIAN con un login exitoso.
 */
export const AUTH_RATE_LIMITS = {
  signInPerIp: { name: 'signin:ip', limit: 20, windowMs: 15 * MINUTE },
  signInFailuresPerEmailIp: { name: 'signin:fail:email-ip', limit: 5, windowMs: 15 * MINUTE },
  signInFailuresPerEmail: { name: 'signin:fail:email', limit: 50, windowMs: 15 * MINUTE },
  signUpPerIp: { name: 'signup:ip', limit: 5, windowMs: 60 * MINUTE },
  verificationPerEmail: { name: 'verify:email', limit: 3, windowMs: 60 * MINUTE },
  verificationPerIp: { name: 'verify:ip', limit: 10, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

/** "Necesito ayuda": evita que un clic repetido llene audit_log. */
export const ONBOARDING_RATE_LIMITS = {
  helpPerUser: { name: 'onboarding:help:user', limit: 5, windowMs: 60 * MINUTE },
  logoUploadPerUser: { name: 'onboarding:logo:user', limit: 20, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

export interface RateLimitResult {
  allowed: boolean;
  hits: number;
  remaining: number;
  retryAfterSeconds: number;
}

/** Clave seudonimizada (HMAC con secreto): nunca guardamos el email ni la IP en claro. */
export const rateLimitKey = (secret: string, rule: RateLimitRule, subject: string) =>
  pseudonymize(secret, `ratelimit:${rule.name}`, subject);

/**
 * Registra un intento y dice si está dentro del límite. Ventana fija por clave, en una sola
 * sentencia atómica (INSERT … ON CONFLICT DO UPDATE): segura con varias instancias en
 * paralelo. Si la base falla, la excepción sube y el request falla (fail closed).
 */
export async function hitRateLimit(
  db: AppDatabase,
  secret: string,
  rule: RateLimitRule,
  subject: string,
  now: Date,
): Promise<RateLimitResult> {
  const key = rateLimitKey(secret, rule, subject);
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

/** Reinicia el contador de una regla (p. ej. tras un login exitoso). */
export async function resetRateLimit(
  db: AppDatabase,
  secret: string,
  rule: RateLimitRule,
  subject: string,
): Promise<void> {
  await db
    .delete(authRateLimits)
    .where(eq(authRateLimits.key, rateLimitKey(secret, rule, subject)));
}

/** Limpieza de ventanas vencidas (para una tarea programada; la tabla no crece sin fin). */
export async function pruneExpiredRateLimits(db: AppDatabase, now: Date): Promise<void> {
  await db.delete(authRateLimits).where(lt(authRateLimits.expiresAt, now));
}

/** Subidas de archivos del catálogo (CAD, PDF, imágenes…). */
export const CATALOG_RATE_LIMITS = {
  assetUploadPerUser: { name: 'catalog:upload:user', limit: 120, windowMs: 60 * MINUTE },
  /** Importaciones de catálogo (Prompt 08): cada una puede costar extracción con IA. */
  importPerUser: { name: 'catalog:import:user', limit: 20, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

/** Vínculos de diseñador (Prompt 09.5): además del límite de 2 intentos por tenant. */
export const LINK_RATE_LIMITS = {
  requestPerUser: { name: 'link:request:user', limit: 10, windowMs: 60 * MINUTE },
  evidenceUploadPerUser: { name: 'link:evidence:user', limit: 30, windowMs: 60 * MINUTE },
  invitePerUser: { name: 'link:invite:user', limit: 50, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

/** Finder (Prompt 11): fotos del espacio y proyectos del diseñador. */
export const PRODUCT_SHEET_RATE_LIMITS = {
  /** "Solicitar al fabricante": cada campo cuenta una vez; esto frena el abuso. */
  fieldRequestPerUser: { name: 'sheet:request:user', limit: 60, windowMs: 60 * MINUTE },
  addToQuotePerUser: { name: 'sheet:quote:user', limit: 120, windowMs: 60 * MINUTE },
  /** Fotos de tela COM del configurador (se guardan en el bucket privado del diseñador). */
  comUploadPerUser: { name: 'sheet:com:user', limit: 30, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

export const FINDER_RATE_LIMITS = {
  photoUploadPerUser: { name: 'finder:photo:user', limit: 60, windowMs: 60 * MINUTE },
  projectCreatePerUser: { name: 'finder:project:user', limit: 30, windowMs: 60 * MINUTE },
  /** Cada detección cuesta (proveedor real): 30 por hora y diseñador. */
  detectionPerUser: { name: 'finder:detect:user', limit: 30, windowMs: 60 * MINUTE },
  /** Cada búsqueda nueva genera un embedding (re-filtrar no cuenta): 120 por hora. */
  matchPerUser: { name: 'finder:match:user', limit: 120, windowMs: 60 * MINUTE },
  /** Cada reemplazo o regeneración llama a FLUX (costo real): 40 por hora y diseñador. */
  replacePerUser: { name: 'finder:replace:user', limit: 40, windowMs: 60 * MINUTE },
  /** Mensajes del Chat IA (también los rechazados, que no llaman a la IA). */
  chatPerUser: { name: 'finder:chat:user', limit: 120, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

/** Carrito y checkout (Prompt 21). */
export const CART_RATE_LIMITS = {
  /** Cantidades, quitar ítems, instalación, tela COM. */
  writePerUser: { name: 'cart:write:user', limit: 600, windowMs: 60 * MINUTE },
  /** Envíos de cotización y compras (cada uno revalida todo el carrito). */
  checkoutPerUser: { name: 'cart:checkout:user', limit: 20, windowMs: 60 * MINUTE },
  /** Intentos de pago (también los rechazados). */
  paymentPerUser: { name: 'cart:payment:user', limit: 10, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

/** "Hablar con un especialista" y tarifas logísticas (Prompt 22). */
export const SPECIALIST_RATE_LIMITS = {
  /** Spec: 10 consultas por hora y diseñador. */
  inquiryPerUser: { name: 'specialist:inquiry:user', limit: 10, windowMs: 60 * MINUTE },
  /** "Marcar como respondida" en la bandeja. */
  answerPerUser: { name: 'specialist:answer:user', limit: 300, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

export const SERVICE_PRICING_RATE_LIMITS = {
  updatePerUser: { name: 'service-pricing:update:user', limit: 30, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

/** Project Boards (Prompt 19). El enlace público se limita por IP (no hay sesión). */
export const BOARD_RATE_LIMITS = {
  createPerUser: { name: 'boards:create:user', limit: 60, windowMs: 60 * MINUTE },
  /** Secciones y pines nuevos (mover/ordenar no cuenta). */
  writePerUser: { name: 'boards:write:user', limit: 600, windowMs: 60 * MINUTE },
  imageUploadPerUser: { name: 'boards:image:user', limit: 60, windowMs: 60 * MINUTE },
  searchPerUser: { name: 'boards:search:user', limit: 600, windowMs: 60 * MINUTE },
  publicViewPerIp: { name: 'boards:public:ip', limit: 300, windowMs: 60 * MINUTE },
  likePerIp: { name: 'boards:like:ip', limit: 120, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;
