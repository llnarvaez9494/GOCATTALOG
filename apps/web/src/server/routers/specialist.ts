import { and, desc, eq, inArray, isNull, or, schema } from '@gocattalog/db';
import {
  createSpecialistInquiryInputSchema,
  listSpecialistInquiriesInputSchema,
  specialistInquiryIdInputSchema,
} from '@gocattalog/domain';
import { MESSAGES } from '@gocattalog/ui/i18n-config';
import { TRPCError } from '@trpc/server';
import { createTranslator } from 'next-intl';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import { resolveQuoteRecipient } from '../cart';
import {
  EMAIL_TEMPLATES,
  enqueuePrerenderedEmail,
  flushEmails,
  NOTIFICATION_KINDS,
  notifyUsers,
  tenantMemberIds,
  type PrerenderedEmail,
} from '../notify';
import { isActiveDesignerStatus } from '../policy';
import { emailLocale, escapeHtml } from '../quote-email';
import { SPECIALIST_RATE_LIMITS } from '../rate-limit';
import type { Services } from '../trpc';
import { designerProcedure, enforceRateLimits, router, tenantMemberProcedure } from '../trpc';
import { PUBLISHED_PRODUCT_STATUS } from './catalog';

const { specialistInquiries, products, quotes, quoteItems, tenants, designers, users } = schema;

export const SPECIALIST_ERRORS = {
  PRODUCT_NOT_FOUND: 'Producto no encontrado',
  QUOTE_NOT_FOUND: 'Cotización no encontrada',
  INQUIRY_NOT_FOUND: 'Consulta no encontrada',
  DESIGNER_INACTIVE: 'DESIGNER_INACTIVE',
} as const;

interface InquiryEmailInput {
  tenantName: string;
  designerName: string;
  designerEmail: string;
  company: string | null;
  context: string;
  message: string;
  url: string;
}

/** Correo al fabricante/dealer: texto del diseñador escapado, sin HTML del usuario. */
export function renderSpecialistEmail(
  locale: ReturnType<typeof emailLocale>,
  i: InquiryEmailInput,
): PrerenderedEmail {
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'specialist.email' });
  const e = escapeHtml;
  const subject = t('subject', { designer: i.designerName });
  const rows: [string, string][] = [
    [t('designer'), `${i.designerName} <${i.designerEmail}>`],
    [t('company'), i.company ?? '—'],
    [t('context'), i.context],
  ];
  const html = [
    `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8"><title>${e(subject)}</title></head>`,
    `<body style="font-family:Arial,Helvetica,sans-serif;color:#1c1917">`,
    `<p>${e(t('intro', { tenant: i.tenantName }))}</p>`,
    `<table cellpadding="4" cellspacing="0" style="font-size:14px">`,
    ...rows.map(([k, v]) => `<tr><td style="color:#57534e">${e(k)}</td><td>${e(v)}</td></tr>`),
    `</table>`,
    `<blockquote style="border-left:4px solid #d6d3d1;margin:16px 0;padding:8px 16px;white-space:pre-wrap">${e(i.message)}</blockquote>`,
    `<p><a href="${e(i.url)}">${e(t('open'))}</a></p>`,
    `</body></html>`,
  ].join('');
  const text = [
    t('intro', { tenant: i.tenantName }),
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    i.message,
    '',
    `${t('open')}: ${i.url}`,
  ].join('\n');
  return { subject, html, text, attachments: [] };
}

const appPath = (services: Services, path: string) =>
  services.appUrl ? new URL(path, services.appUrl).toString() : path;

/**
 * "Hablar con un especialista" (Prompt 22). El diseñador escribe desde la ficha (contexto:
 * producto) o desde el carrito (contexto: su cotización). La consulta llega al fabricante y,
 * si el diseñador tiene dealer con vínculo aprobado, también a ese dealer: notificación en el
 * panel + correo (email_outbox). Bandeja en /specialist-inquiries.
 */
export const specialistRouter = router({
  create: designerProcedure
    .input(createSpecialistInquiryInputSchema)
    .mutation(async ({ ctx, input }) => {
      // Un diseñador suspendido o rechazado no puede escribir al fabricante (como en la ficha).
      if (!isActiveDesignerStatus(ctx.designer.status)) {
        throw new TRPCError({ code: 'FORBIDDEN', message: SPECIALIST_ERRORS.DESIGNER_INACTIVE });
      }
      await enforceRateLimits(ctx, [[SPECIALIST_RATE_LIMITS.inquiryPerUser, ctx.user.id]]);
      const result = await ctx.services.db.transaction(async (tx) => {
        let tenantId: string;
        let tenantName: string;
        let productId: string | null = null;
        let quoteId: string | null = null;
        let dealerId: string | null = null;
        let contextLabel: string;
        if (input.context.kind === 'product') {
          const [product] = await tx
            .select({
              id: products.id,
              tenantId: products.tenantId,
              name: products.name,
              sku: products.sku,
              category: products.officeCategory,
              tenantName: tenants.name,
            })
            .from(products)
            .innerJoin(tenants, eq(tenants.id, products.tenantId))
            .where(
              and(
                eq(products.id, input.context.productId),
                eq(products.status, PUBLISHED_PRODUCT_STATUS),
                isNull(products.deletedAt),
              ),
            )
            .limit(1);
          if (!product) {
            throw new TRPCError({
              code: 'NOT_FOUND',
              message: SPECIALIST_ERRORS.PRODUCT_NOT_FOUND,
            });
          }
          tenantId = product.tenantId;
          tenantName = product.tenantName;
          productId = product.id;
          contextLabel = `${product.name} · SKU ${product.sku} · ${product.category}`;
        } else {
          // Solo una cotización PROPIA (ajena → NOT_FOUND, sin revelar que existe).
          const [quote] = await tx
            .select({
              id: quotes.id,
              tenantId: quotes.tenantId,
              dealerId: quotes.dealerId,
              total: quotes.total,
              currency: quotes.currency,
              tenantName: tenants.name,
            })
            .from(quotes)
            .innerJoin(tenants, eq(tenants.id, quotes.tenantId))
            .where(
              and(eq(quotes.id, input.context.quoteId), eq(quotes.designerId, ctx.designer.id)),
            )
            .limit(1);
          if (!quote) {
            throw new TRPCError({ code: 'NOT_FOUND', message: SPECIALIST_ERRORS.QUOTE_NOT_FOUND });
          }
          const items = await tx
            .select({ name: quoteItems.productName, quantity: quoteItems.quantity })
            .from(quoteItems)
            .where(eq(quoteItems.quoteId, quote.id));
          tenantId = quote.tenantId;
          tenantName = quote.tenantName;
          quoteId = quote.id;
          dealerId = quote.dealerId;
          contextLabel = `#${quote.id.slice(0, 8).toUpperCase()} · ${items
            .map((i) => `${String(i.quantity)}× ${i.name}`)
            .join(', ')
            .slice(0, 400)} · ${quote.total} ${quote.currency}`;
        }
        // El dealer de la cotización solo si el vínculo SIGUE aprobado; si no (o no hay), el
        // dealer aprobado más antiguo del diseñador, o ninguno.
        const recipient = await resolveQuoteRecipient(tx, {
          designerId: ctx.designer.id,
          quoteTenantId: tenantId,
          quoteTenantName: tenantName,
        });
        const approved = new Set(recipient.options.map((o) => o.id));
        dealerId = dealerId !== null && approved.has(dealerId) ? dealerId : recipient.dealerId;
        const now = ctx.services.now();
        const [inquiry] = await tx
          .insert(specialistInquiries)
          .values({
            designerId: ctx.designer.id,
            tenantId,
            dealerId,
            productId,
            quoteId,
            message: input.message,
            createdAt: now,
          })
          .returning({ id: specialistInquiries.id });
        if (!inquiry) throw new Error('specialist_inquiries no devolvió la fila');

        const [designer] = await tx
          .select({ fullName: designers.fullName, company: designers.company, email: users.email })
          .from(designers)
          .innerJoin(users, eq(users.id, designers.userId))
          .where(eq(designers.id, ctx.designer.id))
          .limit(1);
        const designerName = designer?.fullName ?? designer?.email ?? ctx.user.email;
        const targets = [tenantId, ...(dealerId && dealerId !== tenantId ? [dealerId] : [])];
        const targetRows = await tx
          .select({
            id: tenants.id,
            name: tenants.name,
            quoteEmail: tenants.quoteEmail,
            contactEmail: tenants.contactEmail,
            localeDefault: tenants.localeDefault,
          })
          .from(tenants)
          .where(inArray(tenants.id, targets));
        let emails = 0;
        let notified = 0;
        for (const target of targetRows) {
          const members = await tenantMemberIds(tx, target.id);
          notified += members.length;
          await notifyUsers(tx, members, {
            kind: NOTIFICATION_KINDS.SPECIALIST_INQUIRY,
            aboutTenantId: target.id,
            payload: { inquiryId: inquiry.id, designerName, context: input.context.kind },
          });
          const to = target.quoteEmail ?? target.contactEmail;
          if (to) {
            await enqueuePrerenderedEmail(tx, {
              to,
              template: EMAIL_TEMPLATES.SPECIALIST_INQUIRY,
              email: renderSpecialistEmail(emailLocale(target.localeDefault), {
                tenantName: target.name,
                designerName,
                designerEmail: designer?.email ?? ctx.user.email,
                company: designer?.company ?? null,
                context: contextLabel,
                message: input.message,
                url: appPath(ctx.services, '/specialist-inquiries'),
              }),
            });
            emails += 1;
          }
        }
        // El mensaje (texto libre del diseñador) queda en la tabla, NO en el audit.
        await recordAudit(tx, {
          action: AUDIT_ACTIONS.SPECIALIST_INQUIRY_CREATED,
          actorId: ctx.user.id,
          tenantId,
          targetType: 'specialist_inquiry',
          targetId: inquiry.id,
          metadata: {
            context: input.context.kind,
            productId,
            quoteId,
            dealerId,
            notifiedUsers: notified,
            emailsQueued: emails,
          },
        });
        return {
          id: inquiry.id,
          status: 'open' as const,
          routedToDealer: dealerId !== null,
          emailsQueued: emails,
        };
      });
      flushEmails(ctx.services);
      return result;
    }),

  /** Bandeja del fabricante / dealer: las consultas de su tenant (o enrutadas a su dealer). */
  inbox: tenantMemberProcedure
    .input(listSpecialistInquiriesInputSchema.default({ limit: 50 }))
    .query(async ({ ctx, input }) => {
      const visible = or(
        eq(specialistInquiries.tenantId, ctx.tenantId),
        eq(specialistInquiries.dealerId, ctx.tenantId),
      );
      const rows = await ctx.services.db
        .select({
          id: specialistInquiries.id,
          createdAt: specialistInquiries.createdAt,
          status: specialistInquiries.status,
          message: specialistInquiries.message,
          answeredAt: specialistInquiries.answeredAt,
          quoteId: specialistInquiries.quoteId,
          productId: specialistInquiries.productId,
          productName: products.name,
          productSku: products.sku,
          designerName: designers.fullName,
          designerCompany: designers.company,
          designerEmail: users.email,
          manufacturerName: tenants.name,
        })
        .from(specialistInquiries)
        .innerJoin(designers, eq(designers.id, specialistInquiries.designerId))
        .innerJoin(users, eq(users.id, designers.userId))
        .innerJoin(tenants, eq(tenants.id, specialistInquiries.tenantId))
        .leftJoin(
          products,
          and(
            eq(products.id, specialistInquiries.productId),
            eq(products.tenantId, specialistInquiries.tenantId),
          ),
        )
        .where(input.status ? and(visible, eq(specialistInquiries.status, input.status)) : visible)
        .orderBy(desc(specialistInquiries.createdAt), desc(specialistInquiries.id))
        .limit(input.limit);
      return rows.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
        answeredAt: r.answeredAt?.toISOString() ?? null,
        quoteRef: r.quoteId ? r.quoteId.slice(0, 8).toUpperCase() : null,
      }));
    }),

  markAnswered: tenantMemberProcedure
    .input(specialistInquiryIdInputSchema)
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimits(ctx, [[SPECIALIST_RATE_LIMITS.answerPerUser, ctx.user.id]]);
      return ctx.services.db.transaction(async (tx) => {
        const [row] = await tx
          .select({
            id: specialistInquiries.id,
            tenantId: specialistInquiries.tenantId,
            status: specialistInquiries.status,
            answeredAt: specialistInquiries.answeredAt,
          })
          .from(specialistInquiries)
          .where(
            and(
              eq(specialistInquiries.id, input.inquiryId),
              or(
                eq(specialistInquiries.tenantId, ctx.tenantId),
                eq(specialistInquiries.dealerId, ctx.tenantId),
              ),
            ),
          )
          .for('update')
          .limit(1);
        if (!row) {
          throw new TRPCError({ code: 'NOT_FOUND', message: SPECIALIST_ERRORS.INQUIRY_NOT_FOUND });
        }
        if (row.status !== 'open') {
          return {
            id: row.id,
            status: row.status,
            answeredAt: row.answeredAt?.toISOString() ?? null,
          };
        }
        const now = ctx.services.now();
        await tx
          .update(specialistInquiries)
          .set({ status: 'answered', answeredAt: now, answeredBy: ctx.user.id })
          .where(eq(specialistInquiries.id, row.id));
        await recordAudit(tx, {
          action: AUDIT_ACTIONS.SPECIALIST_INQUIRY_ANSWERED,
          actorId: ctx.user.id,
          tenantId: ctx.tenantId,
          targetType: 'specialist_inquiry',
          targetId: row.id,
          metadata: { inquiryTenantId: row.tenantId },
        });
        return { id: row.id, status: 'answered' as const, answeredAt: now.toISOString() };
      });
    }),
});
