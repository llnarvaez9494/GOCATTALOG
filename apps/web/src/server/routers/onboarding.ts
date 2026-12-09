import { and, eq, inArray, isNull, schema, type AppDatabase } from '@gocattalog/db';
import {
  CURRENCY_CODES,
  DEFAULT_BRAND_COLORS,
  DEFAULT_ENTERPRISE_THRESHOLD,
  firstProductStepSchema,
  helpRequestInputSchema,
  isLocale,
  nextStoredStep,
  ONBOARDING_STEP_COUNT,
  parseBranding,
  resumeStep,
  saveStepInputSchema,
  stepKeyOf,
  type CurrencyCode,
  type Locale,
  type SaveStepInput,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import { isUniqueViolation } from '../errors';
import { ONBOARDING_RATE_LIMITS } from '../rate-limit';
import { listOfficeCategories, selectedCategoryCodes } from '../tenant-categories';
import { enforceRateLimits, manufacturerProcedure, router } from '../trpc';

const { tenants, tenantCategories, officeCategories, products } = schema;

/** Códigos de error de negocio del wizard (van en `message`). */
export const ONBOARDING_ERRORS = {
  STEP_NOT_REACHED: 'STEP_NOT_REACHED',
  INCOMPLETE: 'ONBOARDING_INCOMPLETE',
  UNKNOWN_CATEGORY: 'UNKNOWN_CATEGORY',
  CATEGORY_NOT_SELECTED: 'CATEGORY_NOT_SELECTED',
  SKU_EXISTS: 'SKU_EXISTS',
} as const;

const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

type Db = Pick<AppDatabase, 'select' | 'insert' | 'update' | 'delete'>;

async function loadTenant(db: Db, tenantId: string) {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!tenant) throw new TRPCError({ code: 'NOT_FOUND', message: 'Tenant no encontrado' });
  return tenant;
}

/** `locale_default` histórico ('en-US', 'es-MX') → idioma de la interfaz. */
const toLocale = (value: string): Locale => {
  const short = value.slice(0, 2).toLowerCase();
  return isLocale(short) ? short : 'en';
};

const toCurrency = (value: string): CurrencyCode =>
  (CURRENCY_CODES as readonly string[]).includes(value) ? (value as CurrencyCode) : 'USD';

/** Persiste UN paso (dentro de la transacción de saveStep). */
async function persistStep(tx: Db, tenantId: string, input: SaveStepInput, raw: unknown) {
  switch (input.step) {
    case 1: {
      // Se fusiona con lo que ya haya en branding_json (otras claves se conservan).
      const current = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const { fontFamily, ...rest } = input.data;
      const next: Record<string, unknown> = { ...current, ...rest };
      if (fontFamily) next.fontFamily = fontFamily;
      else delete next.fontFamily;
      await tx.update(tenants).set({ brandingJson: next }).where(eq(tenants.id, tenantId));
      return;
    }
    case 2:
      await tx
        .update(tenants)
        .set({
          name: input.data.tradeName,
          legalName: input.data.legalName,
          quoteEmail: input.data.quoteEmail,
          phone: input.data.phone,
          website: input.data.website,
        })
        .where(eq(tenants.id, tenantId));
      return;
    case 3:
      await tx
        .update(tenants)
        .set({ localeDefault: input.data.locale })
        .where(eq(tenants.id, tenantId));
      return;
    case 4: {
      const codes = input.data.categories;
      const known = await tx
        .select({ code: officeCategories.code })
        .from(officeCategories)
        .where(inArray(officeCategories.code, codes));
      if (known.length !== codes.length) throw bad(ONBOARDING_ERRORS.UNKNOWN_CATEGORY);
      await tx.delete(tenantCategories).where(eq(tenantCategories.tenantId, tenantId));
      await tx
        .insert(tenantCategories)
        .values(codes.map((categoryCode) => ({ tenantId, categoryCode })));
      return;
    }
    case 5:
      await tx
        .update(tenants)
        .set({
          enterpriseThreshold: input.data.enterpriseThreshold,
          currency: input.data.currency,
        })
        .where(eq(tenants.id, tenantId));
      return;
  }
}

export const onboardingRouter = router({
  /**
   * Estado del wizard: en qué paso retomar y lo ya guardado de cada paso. Así el fabricante
   * puede salir en el paso 2, cerrar sesión y al volver continúa en el paso 2 con sus datos.
   */
  state: manufacturerProcedure.query(async ({ ctx }) => {
    const { db } = ctx.services;
    const tenant = await loadTenant(db, ctx.tenantId);
    const branding = parseBranding(tenant.brandingJson);
    const raw = (tenant.brandingJson ?? {}) as Record<string, unknown>;
    return {
      step: tenant.onboardingStep,
      resumeAt: resumeStep({
        step: tenant.onboardingStep,
        completedAt: tenant.onboardingCompletedAt,
      }),
      completedAt: tenant.onboardingCompletedAt?.toISOString() ?? null,
      subscriptionStatus: tenant.subscriptionStatus,
      identity: {
        logoUrl: branding.logoUrl ?? null,
        primaryColor: branding.primaryColor ?? DEFAULT_BRAND_COLORS.primaryColor,
        secondaryColor: branding.secondaryColor ?? DEFAULT_BRAND_COLORS.secondaryColor,
        accentColor: branding.accentColor ?? DEFAULT_BRAND_COLORS.accentColor,
        fontFamily: branding.fontFamily ?? null,
        /** ¿Hay branding guardado o son los valores por defecto del formulario? */
        saved: 'primaryColor' in raw,
      },
      contact: {
        tradeName: tenant.name,
        legalName: tenant.legalName ?? '',
        quoteEmail: tenant.quoteEmail ?? tenant.contactEmail,
        phone: tenant.phone ?? '',
        website: tenant.website ?? '',
      },
      locale: toLocale(tenant.localeDefault),
      categories: await selectedCategoryCodes(db, ctx.tenantId),
      pricing: {
        enterpriseThreshold: tenant.enterpriseThreshold || DEFAULT_ENTERPRISE_THRESHOLD,
        currency: toCurrency(tenant.currency),
      },
      availableCategories: await listOfficeCategories(db),
    };
  }),

  /**
   * Guarda un paso (1–5) validado con el MISMO esquema Zod que el formulario.
   * `advance: true` = "Siguiente"; `advance: false` = "Guardar y salir" (se retoma aquí).
   * No se puede guardar un paso al que todavía no se llegó.
   */
  saveStep: manufacturerProcedure.input(saveStepInputSchema).mutation(async ({ ctx, input }) => {
    return ctx.services.db.transaction(async (tx) => {
      const tenant = await loadTenant(tx, ctx.tenantId);
      if (input.step > tenant.onboardingStep) throw bad(ONBOARDING_ERRORS.STEP_NOT_REACHED);
      await persistStep(tx, ctx.tenantId, input, tenant.brandingJson);
      const step = tenant.onboardingCompletedAt
        ? tenant.onboardingStep
        : nextStoredStep(tenant.onboardingStep, input.step, input.advance);
      await tx.update(tenants).set({ onboardingStep: step }).where(eq(tenants.id, ctx.tenantId));
      return { step, completed: tenant.onboardingCompletedAt !== null };
    });
  }),

  /**
   * Paso 6 y cierre: crea el primer producto (opcional) y marca el onboarding como terminado.
   * La suscripción NO se toca: un fabricante nuevo queda en `none` hasta que Stripe la active.
   */
  complete: manufacturerProcedure.input(firstProductStepSchema).mutation(async ({ ctx, input }) => {
    const now = ctx.services.now();
    return ctx.services.db.transaction(async (tx) => {
      const tenant = await loadTenant(tx, ctx.tenantId);
      if (tenant.onboardingCompletedAt) {
        return { completedAt: tenant.onboardingCompletedAt.toISOString(), productId: null };
      }
      const categories = await selectedCategoryCodes(tx, ctx.tenantId);
      const missing = [
        tenant.onboardingStep < ONBOARDING_STEP_COUNT && 'steps',
        !tenant.legalName && 'contact',
        categories.length === 0 && 'categories',
      ].filter(Boolean);
      if (missing.length > 0) throw bad(ONBOARDING_ERRORS.INCOMPLETE);

      let productId: string | null = null;
      if (!input.skip) {
        const { product } = input;
        if (!categories.includes(product.officeCategory)) {
          throw bad(ONBOARDING_ERRORS.CATEGORY_NOT_SELECTED);
        }
        const [existing] = await tx
          .select({ id: products.id })
          .from(products)
          .where(
            and(
              eq(products.tenantId, ctx.tenantId),
              eq(products.sku, product.sku),
              isNull(products.deletedAt),
            ),
          )
          .limit(1);
        if (existing)
          throw new TRPCError({ code: 'CONFLICT', message: ONBOARDING_ERRORS.SKU_EXISTS });
        try {
          const [row] = await tx
            .insert(products)
            .values({
              tenantId: ctx.tenantId,
              sku: product.sku,
              name: product.name,
              officeCategory: product.officeCategory,
              basePrice: product.basePrice.toFixed(2),
              currency: tenant.currency,
              enterpriseThreshold: tenant.enterpriseThreshold,
              // Borrador: se publica desde el panel de catálogo (Prompt 07).
              status: 'draft',
            })
            .returning({ id: products.id });
          productId = row?.id ?? null;
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new TRPCError({ code: 'CONFLICT', message: ONBOARDING_ERRORS.SKU_EXISTS });
          }
          throw error;
        }
      }

      await tx
        .update(tenants)
        .set({ onboardingCompletedAt: now, onboardingStep: ONBOARDING_STEP_COUNT })
        .where(eq(tenants.id, ctx.tenantId));
      await recordAudit(tx, {
        action: AUDIT_ACTIONS.ONBOARDING_COMPLETED,
        actorId: ctx.user.id,
        tenantId: ctx.tenantId,
        targetType: 'tenant',
        targetId: ctx.tenantId,
        metadata: { firstProduct: productId !== null, categories: categories.length },
      });
      return { completedAt: now.toISOString(), productId };
    });
  }),

  /**
   * "Necesito ayuda": deja una solicitud de asistencia en audit_log
   * (acción onboarding.help_requested) con el paso en el que está el fabricante.
   */
  requestHelp: manufacturerProcedure
    .input(helpRequestInputSchema)
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimits(ctx, [[ONBOARDING_RATE_LIMITS.helpPerUser, ctx.user.id]]);
      await recordAudit(ctx.services.db, {
        action: AUDIT_ACTIONS.ONBOARDING_HELP_REQUESTED,
        actorId: ctx.user.id,
        tenantId: ctx.tenantId,
        targetType: 'tenant',
        targetId: ctx.tenantId,
        metadata: {
          step: input.step,
          stepKey: stepKeyOf(input.step),
          ...(input.message ? { message: input.message } : {}),
          requestedAt: ctx.services.now().toISOString(),
        },
      });
      return { ok: true as const };
    }),
});
