import { and, asc, desc, eq, ilike, inArray, schema, sql } from '@gocattalog/db';
import {
  APPROVAL_MODES,
  LINK_STATUSES,
  evidenceItemSchema,
  isCorporateEmailDomain,
  linkProfileSchema,
  linkRequestInputSchema,
  linkSettingsSchema,
  MAX_EVIDENCE_ITEMS,
  rejectDefinitivelyInputSchema,
  rejectInputSchema,
  requestEligibility,
  type EvidenceItem,
  type LinkEvaluation,
  type LinkProfile,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { AUDIT_ACTIONS, recordAudit } from '../audit';
import {
  acceptInvitation,
  activeTenant,
  createInvitation,
  decideLink,
  findInvitation,
  requestLink,
  tenantKindSql,
} from '../designer-links/service';
import { LINK_RATE_LIMITS } from '../rate-limit';
import {
  designerProcedure,
  enforceRateLimits,
  requireRole,
  router,
  tenantMemberProcedure,
} from '../trpc';

const {
  designerEvidenceFiles,
  designerLinkEvents,
  designerLinkRequests,
  designerLinks,
  designers,
  tenants,
  users,
} = schema;

export { LINK_ERRORS as DESIGNER_LINK_ERRORS } from '../designer-links/service';

/** Fabricante/dealer de su tenant, o admin de plataforma (cualquiera). */
const deciderProcedure = requireRole('admin', 'manufacturer', 'dealer');

const evidenceInput = z.array(evidenceItemSchema).max(MAX_EVIDENCE_ITEMS).default([]);

export const designerLinksRouter = router({
  // ── Diseñador ─────────────────────────────────────────────────────────────────────────

  /** Directorio de fabricantes y dealers ACTIVOS (que pagan), con mi estado de vínculo. */
  directory: designerProcedure
    .input(z.object({ query: z.string().trim().max(80).optional() }).default({}))
    .query(async ({ ctx, input }) => {
      const rows = await ctx.services.db
        .select({
          id: tenants.id,
          name: tenants.name,
          website: tenants.website,
          kind: tenantKindSql,
          linkRequirements: tenants.linkRequirements,
          linkStatus: designerLinks.status,
        })
        .from(tenants)
        .leftJoin(
          designerLinks,
          and(
            eq(designerLinks.tenantId, tenants.id),
            eq(designerLinks.designerId, ctx.designer.id),
          ),
        )
        .where(
          and(
            activeTenant(),
            input.query
              ? ilike(tenants.name, `%${input.query.replace(/[%_\\]/g, '')}%`)
              : undefined,
          ),
        )
        .orderBy(asc(tenants.name))
        .limit(50);
      return rows;
    }),

  /** Lo que pide el tenant ANTES de enviar, y si yo puedo (re)solicitar ahora. */
  requirements: designerProcedure
    .input(z.object({ tenantId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const db = ctx.services.db;
      const [tenant] = await db
        .select({
          id: tenants.id,
          name: tenants.name,
          kind: tenantKindSql,
          approvalPolicy: tenants.approvalPolicy,
          linkRequirements: tenants.linkRequirements,
        })
        .from(tenants)
        .where(and(eq(tenants.id, input.tenantId), activeTenant()))
        .limit(1);
      if (!tenant) throw new TRPCError({ code: 'NOT_FOUND', message: 'Tenant no disponible' });
      const [link] = await db
        .select()
        .from(designerLinks)
        .where(
          and(eq(designerLinks.designerId, ctx.designer.id), eq(designerLinks.tenantId, tenant.id)),
        )
        .limit(1);
      const [last] = link
        ? await db
            .select({
              profile: designerLinkRequests.profileJson,
              evidence: designerLinkRequests.evidenceJson,
            })
            .from(designerLinkRequests)
            .where(
              and(
                eq(designerLinkRequests.tenantId, tenant.id),
                eq(designerLinkRequests.linkId, link.id),
              ),
            )
            .orderBy(desc(designerLinkRequests.submittedAt))
            .limit(1)
        : [];
      const [me] = await db
        .select({
          fullName: designers.fullName,
          company: designers.company,
          website: designers.website,
          practiceType: designers.practiceType,
        })
        .from(designers)
        .where(eq(designers.id, ctx.designer.id));
      return {
        tenant,
        corporateDomain: isCorporateEmailDomain(ctx.user.emailDomain),
        emailDomain: ctx.user.emailDomain,
        eligibility: requestEligibility(link ?? null, ctx.services.now()),
        link: link
          ? {
              id: link.id,
              status: link.status,
              attempts: link.attempts,
              rejectionCodes: link.rejectionCodes,
              rejectionReason: link.rejectionReason,
              statusChangedAt: link.statusChangedAt,
            }
          : null,
        /** Para precargar el formulario (y corregir lo que faltó). */
        lastRequest: last
          ? { profile: last.profile as LinkProfile, evidence: last.evidence as EvidenceItem[] }
          : null,
        profile: me ?? null,
      };
    }),

  /** Mis vínculos con su estado, motivo de rechazo y si puedo volver a solicitar. */
  mine: designerProcedure.query(async ({ ctx }) => {
    const rows = await ctx.services.db
      .select({
        id: designerLinks.id,
        tenantId: designerLinks.tenantId,
        tenantName: tenants.name,
        kind: tenantKindSql,
        status: designerLinks.status,
        attempts: designerLinks.attempts,
        lastAttemptAt: designerLinks.lastAttemptAt,
        rejectionCodes: designerLinks.rejectionCodes,
        rejectionReason: designerLinks.rejectionReason,
        statusChangedAt: designerLinks.statusChangedAt,
      })
      .from(designerLinks)
      .innerJoin(tenants, eq(tenants.id, designerLinks.tenantId))
      .where(eq(designerLinks.designerId, ctx.designer.id))
      .orderBy(desc(designerLinks.statusChangedAt));
    const now = ctx.services.now();
    return rows.map((r) => ({
      ...r,
      // El texto del rechazo definitivo describe un fraude: no se le muestra al diseñador.
      rejectionReason: r.status === 'definitively_rejected' ? null : r.rejectionReason,
      eligibility: requestEligibility(r, now),
    }));
  }),

  /** Solicitud o re-solicitud. Devuelve si se aprobó sola o quedó en revisión. */
  request: designerProcedure.input(linkRequestInputSchema).mutation(async ({ ctx, input }) => {
    await enforceRateLimits(ctx, [[LINK_RATE_LIMITS.requestPerUser, ctx.user.id]]);
    return requestLink(ctx, ctx.designer.id, input);
  }),

  /** Datos de una invitación (para mostrar de quién es antes de aceptar). */
  invitation: designerProcedure
    .input(z.object({ token: z.string().min(20).max(200) }))
    .query(async ({ ctx, input }) => {
      const inv = await findInvitation(ctx.services.db, input.token, ctx.services.now());
      if (!inv || (inv.email !== null && inv.email !== ctx.user.email.toLowerCase())) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'LINK_INVITATION_INVALID' });
      }
      return { tenantId: inv.tenantId, tenantName: inv.tenantName, expiresAt: inv.expiresAt };
    }),

  acceptInvitation: designerProcedure
    .input(
      z.object({
        token: z.string().min(20).max(200),
        profile: linkProfileSchema,
        evidence: evidenceInput,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimits(ctx, [[LINK_RATE_LIMITS.requestPerUser, ctx.user.id]]);
      return acceptInvitation(ctx, ctx.designer.id, input);
    }),

  // ── Tenant (fabricante / dealer) ──────────────────────────────────────────────────────

  /** Bandeja de aprobación del tenant. Pendientes primero, por vencimiento de las 24 h. */
  inbox: tenantMemberProcedure
    .input(
      z
        .object({ status: z.enum([...LINK_STATUSES, 'all']).default('pending') })
        .default({ status: 'pending' }),
    )
    .query(async ({ ctx, input }) => {
      const db = ctx.services.db;
      const rows = await db
        .select({
          id: designerLinks.id,
          status: designerLinks.status,
          source: designerLinks.source,
          attempts: designerLinks.attempts,
          reviewDueAt: designerLinks.reviewDueAt,
          statusChangedAt: designerLinks.statusChangedAt,
          rejectionCodes: designerLinks.rejectionCodes,
          email: users.email,
          emailDomain: users.emailDomain,
          fullName: designers.fullName,
          company: designers.company,
          website: designers.website,
          practiceType: designers.practiceType,
        })
        .from(designerLinks)
        .innerJoin(designers, eq(designers.id, designerLinks.designerId))
        .innerJoin(users, eq(users.id, designers.userId))
        .where(
          and(
            eq(designerLinks.tenantId, ctx.tenantId),
            input.status === 'all' ? undefined : eq(designerLinks.status, input.status),
          ),
        )
        .orderBy(asc(designerLinks.reviewDueAt), desc(designerLinks.statusChangedAt))
        .limit(200);
      const ids = rows.map((r) => r.id);
      const latest = ids.length
        ? await db
            .selectDistinctOn([designerLinkRequests.linkId], {
              linkId: designerLinkRequests.linkId,
              evidence: designerLinkRequests.evidenceJson,
              evaluation: designerLinkRequests.evaluationJson,
              submittedAt: designerLinkRequests.submittedAt,
            })
            .from(designerLinkRequests)
            .where(
              and(
                eq(designerLinkRequests.tenantId, ctx.tenantId),
                inArray(designerLinkRequests.linkId, ids),
              ),
            )
            .orderBy(designerLinkRequests.linkId, desc(designerLinkRequests.submittedAt))
        : [];
      const byLink = new Map(latest.map((l) => [l.linkId, l]));
      const now = ctx.services.now();
      const counts = await db
        .select({ status: designerLinks.status, n: sql<number>`count(*)::int` })
        .from(designerLinks)
        .where(eq(designerLinks.tenantId, ctx.tenantId))
        .groupBy(designerLinks.status);
      return {
        counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
        items: rows.map((r) => {
          const req = byLink.get(r.id);
          return {
            ...r,
            corporateDomain: isCorporateEmailDomain(r.emailDomain),
            overdue: r.status === 'pending' && r.reviewDueAt !== null && r.reviewDueAt < now,
            evidence: (req?.evidence ?? []) as EvidenceItem[],
            evaluation: (req?.evaluation ?? null) as LinkEvaluation | null,
            submittedAt: req?.submittedAt ?? null,
          };
        }),
      };
    }),

  /** Detalle: cada intento con su evidencia y la línea de tiempo de transiciones. */
  detail: tenantMemberProcedure
    .input(z.object({ linkId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const db = ctx.services.db;
      const [link] = await db
        .select({
          id: designerLinks.id,
          status: designerLinks.status,
          designerId: designerLinks.designerId,
          email: users.email,
          emailDomain: users.emailDomain,
        })
        .from(designerLinks)
        .innerJoin(designers, eq(designers.id, designerLinks.designerId))
        .innerJoin(users, eq(users.id, designers.userId))
        .where(and(eq(designerLinks.id, input.linkId), eq(designerLinks.tenantId, ctx.tenantId)))
        .limit(1);
      if (!link) throw new TRPCError({ code: 'NOT_FOUND', message: 'Vínculo no encontrado' });
      const requests = await db
        .select()
        .from(designerLinkRequests)
        .where(
          and(
            eq(designerLinkRequests.tenantId, ctx.tenantId),
            eq(designerLinkRequests.linkId, link.id),
          ),
        )
        .orderBy(asc(designerLinkRequests.submittedAt));
      const events = await db
        .select({
          id: designerLinkEvents.id,
          fromStatus: designerLinkEvents.fromStatus,
          toStatus: designerLinkEvents.toStatus,
          action: designerLinkEvents.action,
          actorKind: designerLinkEvents.actorKind,
          actorEmail: users.email,
          reasonCodes: designerLinkEvents.reasonCodes,
          note: designerLinkEvents.note,
          createdAt: designerLinkEvents.createdAt,
        })
        .from(designerLinkEvents)
        .leftJoin(users, eq(users.id, designerLinkEvents.actorId))
        .where(
          and(
            eq(designerLinkEvents.tenantId, ctx.tenantId),
            eq(designerLinkEvents.linkId, link.id),
          ),
        )
        .orderBy(asc(designerLinkEvents.createdAt));
      const fileIds = requests.flatMap((r) =>
        (r.evidenceJson as EvidenceItem[]).flatMap((e) =>
          'fileId' in e && e.fileId ? [e.fileId] : [],
        ),
      );
      const files = fileIds.length
        ? await db
            .select({
              id: designerEvidenceFiles.id,
              fileName: designerEvidenceFiles.fileName,
              contentType: designerEvidenceFiles.contentType,
              sizeBytes: designerEvidenceFiles.sizeBytes,
            })
            .from(designerEvidenceFiles)
            .where(
              and(
                eq(designerEvidenceFiles.designerId, link.designerId),
                inArray(designerEvidenceFiles.id, fileIds),
              ),
            )
        : [];
      return {
        link: { ...link, corporateDomain: isCorporateEmailDomain(link.emailDomain) },
        requests: requests.map((r) => ({
          id: r.id,
          attemptNo: r.attemptNo,
          source: r.source,
          profile: r.profileJson as LinkProfile & { email: string; emailDomain: string },
          evidence: r.evidenceJson as EvidenceItem[],
          evaluation: r.evaluationJson as LinkEvaluation,
          submittedAt: r.submittedAt,
        })),
        events,
        files,
      };
    }),

  /**
   * Aprueba un vínculo. Fabricante o dealer SOLO de su tenant; admin de plataforma de
   * cualquiera. Vínculo de otro tenant o ya resuelto → NOT_FOUND. Diseñador suspendido o
   * rechazado → BAD_REQUEST DESIGNER_NOT_ACTIVE.
   */
  approve: deciderProcedure
    .input(z.object({ linkId: z.uuid() }))
    .mutation(({ ctx, input }) => decideLink(ctx, { action: 'approve', linkId: input.linkId })),

  /** Rechazo con motivo(s) de la lista y texto libre. El diseñador lo ve y puede corregir. */
  reject: deciderProcedure.input(rejectInputSchema).mutation(({ ctx, input }) =>
    decideLink(ctx, {
      action: 'reject',
      linkId: input.linkId,
      reasons: input.reasons,
      ...(input.note ? { note: input.note } : {}),
    }),
  ),

  /** Rechazo definitivo: SOLO fraude. Bloquea toda solicitud futura a este tenant. */
  rejectDefinitively: deciderProcedure
    .input(rejectDefinitivelyInputSchema)
    .mutation(({ ctx, input }) =>
      decideLink(ctx, {
        action: 'reject_definitively',
        linkId: input.linkId,
        fraudDescription: input.fraudDescription,
      }),
    ),

  settings: tenantMemberProcedure.query(async ({ ctx }) => {
    const [row] = await ctx.services.db
      .select({
        approvalPolicy: tenants.approvalPolicy,
        linkRequirements: tenants.linkRequirements,
      })
      .from(tenants)
      .where(eq(tenants.id, ctx.tenantId));
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Tenant no encontrado' });
    return { ...row, approvalModes: APPROVAL_MODES };
  }),

  updateSettings: tenantMemberProcedure
    .input(linkSettingsSchema)
    .mutation(async ({ ctx, input }) => {
      return ctx.services.db.transaction(async (tx) => {
        const [before] = await tx
          .select({
            approvalPolicy: tenants.approvalPolicy,
            linkRequirements: tenants.linkRequirements,
          })
          .from(tenants)
          .where(eq(tenants.id, ctx.tenantId))
          .for('update');
        await tx.update(tenants).set(input).where(eq(tenants.id, ctx.tenantId));
        await recordAudit(tx, {
          action: AUDIT_ACTIONS.DESIGNER_LINK_SETTINGS_UPDATED,
          actorId: ctx.user.id,
          tenantId: ctx.tenantId,
          targetType: 'tenant',
          targetId: ctx.tenantId,
          metadata: { before, after: input },
        });
        return input;
      });
    }),

  /** Invitación por enlace (sin correo) o por correo. El token se muestra una sola vez. */
  invite: tenantMemberProcedure
    .input(z.object({ email: z.email().max(254).optional() }).default({}))
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimits(ctx, [[LINK_RATE_LIMITS.invitePerUser, ctx.user.id]]);
      return createInvitation(ctx, input.email ? { email: input.email } : {});
    }),
});
