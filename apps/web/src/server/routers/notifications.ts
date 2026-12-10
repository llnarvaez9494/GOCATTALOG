import { and, desc, eq, inArray, isNull, schema, sql } from '@gocattalog/db';
import { z } from 'zod';

import { protectedProcedure, router } from '../trpc';

const { notifications } = schema;

/** Notificaciones en la app del usuario actual (Prompt 09.5). */
export const notificationsRouter = router({
  list: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(100).default(30) }).default({ limit: 30 }))
    .query(async ({ ctx, input }) => {
      const items = await ctx.services.db
        .select({
          id: notifications.id,
          kind: notifications.kind,
          payload: notifications.payloadJson,
          readAt: notifications.readAt,
          createdAt: notifications.createdAt,
        })
        .from(notifications)
        .where(eq(notifications.userId, ctx.user.id))
        .orderBy(desc(notifications.createdAt))
        .limit(input.limit);
      const [unread] = await ctx.services.db
        .select({ n: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(eq(notifications.userId, ctx.user.id), isNull(notifications.readAt)));
      return { items, unread: unread?.n ?? 0 };
    }),

  /** Marca como leídas (todas si no se indican ids). Solo las propias. */
  markRead: protectedProcedure
    .input(z.object({ ids: z.array(z.uuid()).max(100).optional() }).default({}))
    .mutation(async ({ ctx, input }) => {
      const rows = await ctx.services.db
        .update(notifications)
        .set({ readAt: ctx.services.now() })
        .where(
          and(
            eq(notifications.userId, ctx.user.id),
            isNull(notifications.readAt),
            input.ids ? inArray(notifications.id, input.ids) : undefined,
          ),
        )
        .returning({ id: notifications.id });
      return { updated: rows.length };
    }),
});
