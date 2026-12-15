import type { ImportDispatcher } from '@gocattalog/catalog-import';
import type { AppDatabase } from '@gocattalog/db';
import { isTenantRole, type UserRole } from '@gocattalog/domain';
import { initTRPC, TRPCError } from '@trpc/server';

import type { AssetStorage } from './assets';
import type { AuthProvider } from './auth/provider';
import type { EmbeddingBackend } from '@gocattalog/ai-provider';

import type { FinderDetector } from './finder-detection';
import type { FinderReplacer } from './finder-replace';
import type { PaymentGateway } from './payments';
import { resolveAppUser } from './auth/users';
import { getClientIpPolicy, readClientIp, type ClientIpPolicy } from './client-ip';
import type { Mailer } from './notify';
import type { SpacePhotoStorage } from './space-photos-storage';
import { hitRateLimit, resetRateLimit, type RateLimitRule } from './rate-limit';

/** Dependencias del servidor: inyectables para que los tests usen PGlite y un auth falso. */
export interface Services {
  db: AppDatabase;
  auth: AuthProvider;
  now: () => Date;
  /** Secreto para seudonimizar IPs y correos (HMAC). AUTH_HASH_SECRET en producción. */
  hashSecret: string;
  /** Archivos subidos por los tenants (logo del onboarding). */
  assets: AssetStorage;
  /** Archivos de importación de catálogo (privados: nunca se sirven por URL pública). */
  importFiles: AssetStorage;
  /** Procesamiento de importaciones (cola BullMQ o en proceso). */
  imports: ImportDispatcher;
  /** Documentos de evidencia de diseñadores (privados; bucket `designer-evidence`). */
  evidenceFiles: AssetStorage;
  /** Fotos del espacio del Finder (privadas; bucket `space-photos`, subida con URL firmada). */
  spacePhotos: SpacePhotoStorage;
  /** Detección del mobiliario del Finder (vía @gocattalog/ai-provider). */
  finderDetector: FinderDetector;
  /** Embeddings de imagen de Finder Match (stub o Jina CLIP v2, vía @gocattalog/ai-provider). */
  finderEmbedder: EmbeddingBackend;
  /** Reemplazo con IA del Finder (máscara + FLUX vía ai-provider, Prompt 16). */
  finderReplacer: FinderReplacer;
  /**
   * Pasarela de pago de la compra directa (Prompt 21; solo simulada). null = no hay pasarela:
   * "Comprar ahora" no se ofrece y el servidor responde PAYMENTS_UNAVAILABLE.
   */
  payments?: PaymentGateway | null;
  /** Envío de correo de la bandeja de salida. null = se encolan y no se envían. */
  mailer?: Mailer | null;
  /** URL pública de la app (enlaces en correos e invitaciones). */
  appUrl?: string;
}

export interface Context {
  services: Services;
  /** Bearer token del header Authorization (null si no viene). */
  accessToken: string | null;
  /** IP del cliente según la política de proxies de confianza (ver client-ip.ts). */
  clientIp: string;
}

export function readBearerToken(headers: Headers): string | null {
  const header = headers.get('authorization');
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  return match?.[1] ?? null;
}

/**
 * Contexto por request. Los servicios se resuelven de forma perezosa: un endpoint público
 * como `health` funciona aunque no haya base ni Supabase configurados.
 */
export function createContext(
  resolveServices: () => Services,
  req: Request,
  ipPolicy: ClientIpPolicy = getClientIpPolicy(process.env),
): Context {
  return {
    get services() {
      return resolveServices();
    },
    accessToken: readBearerToken(req.headers),
    clientIp: readClientIp(req.headers, ipPolicy),
  };
}

const t = initTRPC.context<Context>().create();

export const router = t.router;
export const createCallerFactory = t.createCallerFactory;
export const publicProcedure = t.procedure;

/** Códigos de error de negocio (van en `message`; el cliente los distingue). */
export const AUTH_ERRORS = {
  NOT_AUTHENTICATED: 'NOT_AUTHENTICATED',
  ACCOUNT_NOT_PROVISIONED: 'ACCOUNT_NOT_PROVISIONED',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  ROLE_NOT_ALLOWED: 'ROLE_NOT_ALLOWED',
  RATE_LIMITED: 'RATE_LIMITED',
} as const;

export type RateLimitCheck = readonly [RateLimitRule, string];

/**
 * Aplica reglas de rate limiting; lanza TOO_MANY_REQUESTS si alguna se excede.
 * Se evalúan TODAS (cada intento cuenta en cada regla).
 */
export async function enforceRateLimits(
  ctx: Context,
  checks: readonly RateLimitCheck[],
): Promise<void> {
  const { db, hashSecret } = ctx.services;
  const now = ctx.services.now();
  let retryAfter = 0;
  for (const [rule, subject] of checks) {
    const result = await hitRateLimit(db, hashSecret, rule, subject, now);
    if (!result.allowed) retryAfter = Math.max(retryAfter, result.retryAfterSeconds);
  }
  if (retryAfter > 0) {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: `${AUTH_ERRORS.RATE_LIMITED}: reintenta en ${String(retryAfter)} s`,
    });
  }
}

/** Reinicia contadores: el intento terminó bien y no debe contar como fallo. */
export async function resetRateLimits(
  ctx: Context,
  checks: readonly RateLimitCheck[],
): Promise<void> {
  for (const [rule, subject] of checks) {
    await resetRateLimit(ctx.services.db, ctx.services.hashSecret, rule, subject);
  }
}

/**
 * Guard 1 — autenticado: token válido en el proveedor + cuenta en nuestra tabla users.
 * El rol y el tenant salen de la base, nunca del token ni del input.
 */
const authed = t.middleware(async ({ ctx, next }) => {
  if (!ctx.accessToken) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: AUTH_ERRORS.NOT_AUTHENTICATED });
  }
  const identity = await ctx.services.auth.getIdentity(ctx.accessToken);
  if (!identity) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: AUTH_ERRORS.NOT_AUTHENTICATED });
  }
  const user = await resolveAppUser(ctx.services.db, identity, ctx.services.now());
  if (!user) {
    throw new TRPCError({ code: 'FORBIDDEN', message: AUTH_ERRORS.ACCOUNT_NOT_PROVISIONED });
  }
  return next({
    ctx: {
      accessToken: ctx.accessToken,
      user,
      /** Usuario que realmente actúa (en el Prompt 25 puede diferir al "entrar como"). */
      actor: user,
      impersonatorId: null as string | null,
    },
  });
});

/** Sesión válida aunque el correo no esté verificado (solo auth.me / auth.logout). */
export const sessionProcedure = publicProcedure.use(authed);

/** Guard 2 — autenticado + correo verificado. Base de todos los guards por rol. */
export const protectedProcedure = sessionProcedure.use(({ ctx, next }) => {
  if (!ctx.user.emailVerified) {
    throw new TRPCError({ code: 'FORBIDDEN', message: AUTH_ERRORS.EMAIL_NOT_VERIFIED });
  }
  return next();
});

/** Fábrica de guards por rol. */
export const requireRole = (...roles: readonly UserRole[]) =>
  protectedProcedure.use(({ ctx, next }) => {
    if (!roles.includes(ctx.user.role)) {
      throw new TRPCError({ code: 'FORBIDDEN', message: AUTH_ERRORS.ROLE_NOT_ALLOWED });
    }
    return next();
  });

/** Guard admin: admin de PLATAFORMA (equipo Gocattalog), acceso global. */
export const adminProcedure = requireRole('admin');

/**
 * Guard de miembro de tenant (manufacturer o dealer): expone `ctx.tenantId` como string.
 * Los procedimientos filtran SIEMPRE por ctx.tenantId; nunca por un tenantId del input.
 */
const tenantScoped = (...roles: readonly ('manufacturer' | 'dealer')[]) =>
  requireRole(...roles).use(({ ctx, next }) => {
    const { tenantId, role } = ctx.user;
    if (!isTenantRole(role) || tenantId === null) {
      // El CHECK users_tenant_by_role_ck hace esto imposible; si pasa, es un bug.
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Usuario sin tenant' });
    }
    return next({ ctx: { tenantId } });
  });

/** Guard manufacturer: solo su tenant_id. */
export const manufacturerProcedure = tenantScoped('manufacturer');
/** Guard dealer: solo su tenant_id. */
export const dealerProcedure = tenantScoped('dealer');
/** Manufacturer o dealer: solo su tenant_id. */
export const tenantMemberProcedure = tenantScoped('manufacturer', 'dealer');

/** Guard designer: su cuenta (perfil de diseñador) y, por política, sus tenants vinculados. */
export const designerProcedure = requireRole('designer').use(async ({ ctx, next }) => {
  const designer = await ctx.services.db.query.designers.findFirst({
    where: (d, { eq }) => eq(d.userId, ctx.user.id),
    columns: { id: true, status: true, premiumStatus: true },
  });
  if (!designer) {
    throw new TRPCError({ code: 'FORBIDDEN', message: AUTH_ERRORS.ACCOUNT_NOT_PROVISIONED });
  }
  return next({ ctx: { designer } });
});
