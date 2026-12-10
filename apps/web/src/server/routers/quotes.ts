import { and, eq, schema } from '@gocattalog/db';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import { canSubmitFormalQuote, resolveTenantAccess } from '../policy';
import { designerProcedure, router } from '../trpc';

const { quotes } = schema;

export const QUOTE_ERRORS = {
  /** Sin vínculo aprobado con el tenant de la cotización (Prompt 09.5). */
  LINK_REQUIRED: 'QUOTE_LINK_REQUIRED',
  NOT_DRAFT: 'QUOTE_NOT_DRAFT',
} as const;

export const quotesRouter = router({
  /**
   * Envía una cotización formal (draft → submitted). SOLO con vínculo aprobado al tenant:
   * sin él, el diseñador puede explorar y configurar, pero no enviar. La verificación es del
   * servidor; la UI solo la refleja.
   */
  submitFormal: designerProcedure
    .input(z.object({ quoteId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.services.db.transaction(async (tx) => {
        const [quote] = await tx
          .select({ id: quotes.id, tenantId: quotes.tenantId, status: quotes.status })
          .from(quotes)
          .where(and(eq(quotes.id, input.quoteId), eq(quotes.designerId, ctx.designer.id)))
          .for('update');
        if (!quote) throw new TRPCError({ code: 'NOT_FOUND', message: 'Cotización no encontrada' });
        const access = await resolveTenantAccess(tx, ctx.user, quote.tenantId);
        if (!canSubmitFormalQuote(access)) {
          throw new TRPCError({ code: 'FORBIDDEN', message: QUOTE_ERRORS.LINK_REQUIRED });
        }
        if (quote.status !== 'draft') {
          throw new TRPCError({ code: 'CONFLICT', message: QUOTE_ERRORS.NOT_DRAFT });
        }
        const now = ctx.services.now();
        await tx
          .update(quotes)
          .set({ status: 'submitted', updatedAt: now })
          .where(eq(quotes.id, quote.id));
        await recordAudit(tx, {
          action: AUDIT_ACTIONS.QUOTE_FORMAL_SUBMITTED,
          actorId: ctx.user.id,
          tenantId: quote.tenantId,
          targetType: 'quote',
          targetId: quote.id,
        });
        return { id: quote.id, status: 'submitted' as const };
      });
    }),
});
