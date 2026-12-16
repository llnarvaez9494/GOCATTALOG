import { eq, schema } from '@gocattalog/db';
import {
  SERVICE_PRICING_DEFAULTS,
  SERVICE_TIERS,
  updateServicePricingInputSchema,
} from '@gocattalog/domain';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import { SERVICE_PRICING_RATE_LIMITS } from '../rate-limit';
import { enforceRateLimits, manufacturerProcedure, router } from '../trpc';

const { tenantServicePricing } = schema;

/**
 * Panel → Logística (Prompt 22): tarifas de los 3 tiers del fabricante. Sin fila, el tier se
 * muestra al diseñador como "Consultar con el dealer"; el panel propone los defaults.
 */
export const servicePricingRouter = router({
  get: manufacturerProcedure.query(async ({ ctx }) => {
    // Filas propias tal cual (también las inactivas, con sus valores guardados); sin fila, los
    // defaults como sugerencia (el diseñador verá "Consultar con el dealer" hasta guardar).
    const rows = await ctx.services.db
      .select({
        tier: tenantServicePricing.tier,
        active: tenantServicePricing.active,
        baseFeeCents: tenantServicePricing.baseFeeCents,
        perItemFeeCents: tenantServicePricing.perItemFeeCents,
        leadTimeExtraDays: tenantServicePricing.leadTimeExtraDays,
      })
      .from(tenantServicePricing)
      .where(eq(tenantServicePricing.tenantId, ctx.tenantId));
    return {
      tiers: SERVICE_TIERS.map((tier) => {
        const row = rows.find((r) => r.tier === tier);
        const source = row ?? SERVICE_PRICING_DEFAULTS[tier];
        return {
          tier,
          configured: row !== undefined,
          active: row?.active ?? false,
          baseFeeCents: tier === 'dropoff' ? 0 : source.baseFeeCents,
          perItemFeeCents: tier === 'dropoff' ? 0 : source.perItemFeeCents,
          leadTimeExtraDays: source.leadTimeExtraDays,
        };
      }),
    };
  }),

  update: manufacturerProcedure
    .input(updateServicePricingInputSchema)
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimits(ctx, [[SERVICE_PRICING_RATE_LIMITS.updatePerUser, ctx.user.id]]);
      const now = ctx.services.now();
      await ctx.services.db.transaction(async (tx) => {
        for (const t of input.tiers) {
          const values = {
            baseFeeCents: t.tier === 'dropoff' ? 0 : t.baseFeeCents,
            perItemFeeCents: t.tier === 'dropoff' ? 0 : t.perItemFeeCents,
            leadTimeExtraDays: t.leadTimeExtraDays,
            active: t.active,
            updatedAt: now,
          };
          await tx
            .insert(tenantServicePricing)
            .values({ tenantId: ctx.tenantId, tier: t.tier, ...values, createdAt: now })
            .onConflictDoUpdate({
              target: [tenantServicePricing.tenantId, tenantServicePricing.tier],
              set: values,
            });
        }
        await recordAudit(tx, {
          action: AUDIT_ACTIONS.SERVICE_PRICING_UPDATED,
          actorId: ctx.user.id,
          tenantId: ctx.tenantId,
          targetType: 'tenant',
          targetId: ctx.tenantId,
          metadata: { tiers: input.tiers },
        });
      });
      return { updated: input.tiers.length };
    }),
});
