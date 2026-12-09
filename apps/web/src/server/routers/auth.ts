import { schema } from '@gocattalog/db';
import { emailSchema, extractEmailDomain, passwordSchema } from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import { resolveAppUser } from '../auth/users';
import { isUniqueViolation } from '../errors';
import { pseudonymize } from '../pseudonym';
import { AUTH_RATE_LIMITS } from '../rate-limit';
import {
  AUTH_ERRORS,
  enforceRateLimits,
  publicProcedure,
  resetRateLimits,
  router,
  sessionProcedure,
  type RateLimitCheck,
} from '../trpc';

/** Alta: aplica la política de contraseñas. */
const signUpInput = z.object({ email: emailSchema, password: passwordSchema });

/**
 * Login: NO aplica la política de alta (una cuenta con una contraseña anterior o creada por
 * un admin debe poder entrar). Solo exige que venga algo y acota el tamaño del payload;
 * si la contraseña es correcta lo decide el proveedor.
 */
const signInInput = z.object({ email: emailSchema, password: z.string().min(1).max(1024) });

/** Respuesta idéntica exista o no el correo (anti-enumeración). */
const GENERIC_SIGNUP_RESPONSE = {
  ok: true as const,
  message: 'Si el correo es válido, recibirás un enlace para verificarlo.',
};

export const authRouter = router({
  /**
   * Registro self-service de DISEÑADORES. Los usuarios de fabricantes y dealers los crea un
   * admin de plataforma y los activan al iniciar sesión con su correo verificado.
   * Guarda el dominio del correo en users.email_domain (política del Prompt 09.5).
   */
  signUp: publicProcedure.input(signUpInput).mutation(async ({ ctx, input }) => {
    await enforceRateLimits(ctx, [[AUTH_RATE_LIMITS.signUpPerIp, ctx.clientIp]]);
    const emailDomain = extractEmailDomain(input.email);

    const result = await ctx.services.auth.signUp(input.email, input.password);
    if (result.status === 'exists') return GENERIC_SIGNUP_RESPONSE;

    try {
      await ctx.services.db.transaction(async (tx) => {
        const [user] = await tx
          .insert(schema.users)
          .values({
            role: 'designer',
            tenantId: null,
            email: input.email,
            emailDomain,
            authProviderId: result.authUserId,
          })
          .returning({ id: schema.users.id });
        if (!user) throw new Error('No se creó el usuario');
        await tx.insert(schema.designers).values({ userId: user.id });
      });
    } catch (error) {
      // Ya había una fila con ese correo (p. ej. creada por un admin): la cuenta se reclama
      // al iniciar sesión verificado. Misma respuesta genérica.
      if (isUniqueViolation(error)) return GENERIC_SIGNUP_RESPONSE;
      // Compensación: no dejar una cuenta de Supabase sin usuario en nuestra base.
      await ctx.services.auth.deleteUser(result.authUserId).catch(() => undefined);
      throw error;
    }
    return GENERIC_SIGNUP_RESPONSE;
  }),

  /**
   * Inicio de sesión. Rate limit por IP, por correo+IP y por correo (tope alto, temporal).
   * Un login exitoso reinicia los contadores de fallos. Registra el login en audit_log.
   */
  signIn: publicProcedure.input(signInInput).mutation(async ({ ctx, input }) => {
    const failureCounters: RateLimitCheck[] = [
      [AUTH_RATE_LIMITS.signInFailuresPerEmailIp, `${input.email}|${ctx.clientIp}`],
      [AUTH_RATE_LIMITS.signInFailuresPerEmail, input.email],
    ];
    await enforceRateLimits(ctx, [
      [AUTH_RATE_LIMITS.signInPerIp, ctx.clientIp],
      ...failureCounters,
    ]);

    const result = await ctx.services.auth.signIn(input.email, input.password);
    if (!result.ok) {
      if (result.reason === 'email_not_verified') {
        throw new TRPCError({ code: 'FORBIDDEN', message: AUTH_ERRORS.EMAIL_NOT_VERIFIED });
      }
      throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Credenciales inválidas' });
    }

    const user = await resolveAppUser(ctx.services.db, result.identity, ctx.services.now());
    if (!user) {
      await ctx.services.auth.signOut(result.session.accessToken).catch(() => undefined);
      throw new TRPCError({ code: 'FORBIDDEN', message: AUTH_ERRORS.ACCOUNT_NOT_PROVISIONED });
    }

    await resetRateLimits(ctx, failureCounters);
    await recordAudit(ctx.services.db, {
      action: AUDIT_ACTIONS.LOGIN,
      actorId: user.id,
      tenantId: user.tenantId,
      targetType: 'user',
      targetId: user.id,
      metadata: { ipHash: pseudonymize(ctx.services.hashSecret, 'audit:ip', ctx.clientIp) },
    });

    return {
      session: result.session,
      user: { id: user.id, role: user.role, tenantId: user.tenantId, email: user.email },
    };
  }),

  /** Usuario actual: rol, tenant y estado de verificación. */
  me: sessionProcedure.query(async ({ ctx }) => {
    const { user } = ctx;
    const tenant = user.tenantId
      ? await ctx.services.db.query.tenants.findFirst({
          where: (t, { eq }) => eq(t.id, user.tenantId ?? ''),
          columns: {
            id: true,
            name: true,
            onboardingStep: true,
            onboardingCompletedAt: true,
          },
        })
      : undefined;
    return {
      user: {
        id: user.id,
        email: user.email,
        emailDomain: user.emailDomain,
        role: user.role,
        emailVerified: user.emailVerified,
      },
      tenant: tenant
        ? {
            id: tenant.id,
            name: tenant.name,
            /** Solo fabricantes pasan por el wizard: el cliente redirige a /onboarding. */
            onboarding:
              user.role === 'manufacturer'
                ? {
                    step: tenant.onboardingStep,
                    completed: tenant.onboardingCompletedAt !== null,
                  }
                : null,
          }
        : null,
    };
  }),

  /** Cierra la sesión del token actual (el token deja de ser válido de inmediato). */
  logout: sessionProcedure.mutation(async ({ ctx }) => {
    await ctx.services.auth.signOut(ctx.accessToken);
    await recordAudit(ctx.services.db, {
      action: AUDIT_ACTIONS.LOGOUT,
      actorId: ctx.user.id,
      tenantId: ctx.user.tenantId,
      targetType: 'user',
      targetId: ctx.user.id,
    });
    return { ok: true as const };
  }),

  /** Reenvía el correo de verificación. Misma respuesta exista o no la cuenta. */
  requestEmailVerification: publicProcedure
    .input(z.object({ email: emailSchema }))
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimits(ctx, [
        [AUTH_RATE_LIMITS.verificationPerIp, ctx.clientIp],
        [AUTH_RATE_LIMITS.verificationPerEmail, input.email],
      ]);
      await ctx.services.auth.resendVerification(input.email).catch(() => undefined);
      return {
        ok: true as const,
        message: 'Si la cuenta existe y no está verificada, te enviamos un nuevo enlace.',
      };
    }),
});
