import { and, eq, schema } from '@gocattalog/db';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import { isActiveDesignerStatus } from '../policy';
import { requireRole, router } from '../trpc';

const { designerLinks, designers } = schema;

export const DESIGNER_LINK_ERRORS = {
  DESIGNER_NOT_ACTIVE: 'DESIGNER_NOT_ACTIVE',
} as const;

export const designerLinksRouter = router({
  /**
   * Aprueba un vínculo diseñador↔tenant. Fabricante o dealer SOLO de su tenant; admin de
   * plataforma de cualquiera. Vínculo de otro tenant o ya resuelto → NOT_FOUND (no revela
   * que existe). Diseñador suspendido o rechazado → BAD_REQUEST DESIGNER_NOT_ACTIVE.
   * La aprobación y su registro en audit_log van en la misma transacción.
   */
  approve: requireRole('admin', 'manufacturer', 'dealer')
    .input(z.object({ linkId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const now = ctx.services.now();
      return ctx.services.db.transaction(async (tx) => {
        const scope =
          ctx.user.role === 'admin'
            ? undefined
            : eq(designerLinks.tenantId, ctx.user.tenantId ?? '');

        // Bloquea el vínculo y el diseñador: nadie cambia su estado mientras se decide.
        const [link] = await tx
          .select({
            id: designerLinks.id,
            tenantId: designerLinks.tenantId,
            designerId: designerLinks.designerId,
            designerStatus: designers.status,
          })
          .from(designerLinks)
          .innerJoin(designers, eq(designers.id, designerLinks.designerId))
          .where(
            and(eq(designerLinks.id, input.linkId), eq(designerLinks.status, 'pending'), scope),
          )
          .for('update');
        if (!link) throw new TRPCError({ code: 'NOT_FOUND', message: 'Vínculo no encontrado' });
        if (!isActiveDesignerStatus(link.designerStatus)) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: DESIGNER_LINK_ERRORS.DESIGNER_NOT_ACTIVE,
          });
        }

        await tx
          .update(designerLinks)
          .set({ status: 'approved', approvedBy: ctx.user.id, approvedAt: now })
          .where(eq(designerLinks.id, link.id));

        await recordAudit(tx, {
          action: AUDIT_ACTIONS.DESIGNER_LINK_APPROVE,
          actorId: ctx.user.id,
          tenantId: link.tenantId,
          targetType: 'designer_link',
          targetId: link.id,
          metadata: { designerId: link.designerId },
        });
        return { id: link.id, status: 'approved' as const };
      });
    }),
});
