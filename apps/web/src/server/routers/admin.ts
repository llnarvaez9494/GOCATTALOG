import { eq, schema } from '@gocattalog/db';
import { isTenantRole, userRoleSchema } from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import { isForeignKeyViolation } from '../errors';
import { adminProcedure, router } from '../trpc';

const { users, designers } = schema;

const setUserRoleInput = z
  .object({ userId: z.uuid(), role: userRoleSchema, tenantId: z.uuid().nullish() })
  .refine((v) => isTenantRole(v.role) === Boolean(v.tenantId), {
    error: 'manufacturer y dealer requieren tenantId; admin y designer no lo llevan',
    path: ['tenantId'],
  });

export const adminRouter = router({
  /**
   * Cambia el rol (y el tenant) de un usuario. Solo admin de plataforma. Queda en
   * audit_log con el antes y el después, en la misma transacción.
   */
  setUserRole: adminProcedure.input(setUserRoleInput).mutation(async ({ ctx, input }) => {
    if (input.userId === ctx.user.id) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Un admin no puede cambiar su propio rol',
      });
    }
    const tenantId = isTenantRole(input.role) ? (input.tenantId ?? null) : null;

    try {
      return await ctx.services.db.transaction(async (tx) => {
        const [before] = await tx
          .select({ role: users.role, tenantId: users.tenantId })
          .from(users)
          .where(eq(users.id, input.userId))
          .for('update');
        if (!before) throw new TRPCError({ code: 'NOT_FOUND', message: 'Usuario no encontrado' });

        await tx
          .update(users)
          .set({ role: input.role, tenantId })
          .where(eq(users.id, input.userId));
        if (input.role === 'designer') {
          await tx
            .insert(designers)
            .values({ userId: input.userId })
            .onConflictDoNothing({ target: designers.userId });
        }

        await recordAudit(tx, {
          action: AUDIT_ACTIONS.USER_ROLE_CHANGE,
          actorId: ctx.user.id,
          tenantId: tenantId ?? before.tenantId,
          targetType: 'user',
          targetId: input.userId,
          metadata: {
            from: before.role,
            to: input.role,
            fromTenant: before.tenantId,
            toTenant: tenantId,
          },
        });
        return { userId: input.userId, role: input.role, tenantId };
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'El tenant no existe' });
      }
      throw error;
    }
  }),
});
