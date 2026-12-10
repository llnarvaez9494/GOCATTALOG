import { createHash, randomBytes } from 'node:crypto';

import { and, desc, eq, inArray, isNull, schema, sql, type AppDatabase } from '@gocattalog/db';
import {
  evaluateLinkRequest,
  MANUAL_REVIEW_SLA_HOURS,
  missingRequirements,
  nextLinkStatus,
  correctsRejection,
  requestEligibility,
  type EvidenceItem,
  type LinkAction,
  type LinkActorKind,
  type LinkEvaluation,
  type LinkProfile,
  type LinkState,
  type LinkStatus,
  type RejectionReason,
  type ReRequestBlock,
} from '@gocattalog/domain';
import { TRPCError } from '@trpc/server';

import { AUDIT_ACTIONS, recordAudit, type AuditAction } from '../audit';
import type { AppUser } from '../auth/users';
import {
  EMAIL_TEMPLATES,
  NOTIFICATION_KINDS,
  deliverPendingEmails,
  enqueueEmail,
  notifyUsers,
  tenantMemberIds,
} from '../notify';
import { isActiveDesignerStatus } from '../policy';
import type { Services } from '../trpc';

const {
  designerEvidenceFiles,
  designerInvitations,
  designerLinkEvents,
  designerLinkRequests,
  designerLinks,
  designers,
  tenants,
  users,
} = schema;

/** Códigos de error de negocio (van en `message`; el cliente los traduce). */
export const LINK_ERRORS = {
  TENANT_NOT_AVAILABLE: 'LINK_TENANT_NOT_AVAILABLE',
  DESIGNER_NOT_ACTIVE: 'DESIGNER_NOT_ACTIVE',
  REQUIREMENTS_NOT_MET: 'LINK_REQUIREMENTS_NOT_MET',
  EVIDENCE_FILE_NOT_FOUND: 'LINK_EVIDENCE_FILE_NOT_FOUND',
  NOT_CORRECTED: 'LINK_NOT_CORRECTED',
  DEFINITIVELY_REJECTED: 'LINK_DEFINITIVELY_REJECTED',
  MAX_ATTEMPTS: 'LINK_MAX_ATTEMPTS',
  TOO_SOON: 'LINK_TOO_SOON',
  ALREADY_PENDING: 'LINK_ALREADY_PENDING',
  ALREADY_APPROVED: 'LINK_ALREADY_APPROVED',
  REVOKED: 'LINK_REVOKED',
  INVALID_TRANSITION: 'LINK_INVALID_TRANSITION',
  INVITATION_INVALID: 'LINK_INVITATION_INVALID',
} as const;

const BLOCK_ERRORS: Record<ReRequestBlock, { code: TRPCError['code']; message: string }> = {
  DEFINITIVELY_REJECTED: { code: 'FORBIDDEN', message: LINK_ERRORS.DEFINITIVELY_REJECTED },
  MAX_ATTEMPTS: { code: 'FORBIDDEN', message: LINK_ERRORS.MAX_ATTEMPTS },
  TOO_SOON: { code: 'PRECONDITION_FAILED', message: LINK_ERRORS.TOO_SOON },
  ALREADY_PENDING: { code: 'CONFLICT', message: LINK_ERRORS.ALREADY_PENDING },
  ALREADY_APPROVED: { code: 'CONFLICT', message: LINK_ERRORS.ALREADY_APPROVED },
  REVOKED: { code: 'FORBIDDEN', message: LINK_ERRORS.REVOKED },
};

/** Un tenant "activo" para el directorio: paga (suscripción activa o en gracia). */
export const ACTIVE_SUBSCRIPTION = ['active', 'past_due'] as const;
export const activeTenant = () => inArray(tenants.subscriptionStatus, [...ACTIVE_SUBSCRIPTION]);

/** Dealer si alguno de sus usuarios es dealer; si no, fabricante. */
export const tenantKindSql = sql<'dealer' | 'manufacturer'>`case when exists (
  select 1 from ${users} u where u.tenant_id = ${tenants.id} and u.role = 'dealer'
) then 'dealer' else 'manufacturer' end`;

type Tx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

export interface LinkCtx {
  services: Services;
  user: AppUser;
}

/** Bloqueo de negocio que se audita FUERA de la transacción (que se revierte). */
class LinkBlocked extends Error {
  constructor(
    readonly error: { code: TRPCError['code']; message: string },
    readonly detail: Record<string, unknown>,
  ) {
    super(error.message);
  }
}

const HOUR = 60 * 60 * 1000;
const appPath = (services: Services, path: string) =>
  services.appUrl ? new URL(path, services.appUrl).toString() : path;

/** Escribe la transición: estado del vínculo + evento inmutable + audit_log. */
async function writeTransition(
  tx: Tx,
  input: {
    linkId: string;
    tenantId: string;
    from: LinkState;
    action: LinkAction;
    actorKind: LinkActorKind;
    actorId: string | null;
    now: Date;
    audit: AuditAction;
    reasonCodes?: readonly string[];
    note?: string | null;
    requestId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<LinkStatus> {
  const to = nextLinkStatus(input.from, input.action, input.actorKind);
  await tx.insert(designerLinkEvents).values({
    tenantId: input.tenantId,
    linkId: input.linkId,
    fromStatus: input.from,
    toStatus: to,
    action: input.action,
    actorId: input.actorId,
    actorKind: input.actorKind,
    reasonCodes: [...(input.reasonCodes ?? [])],
    note: input.note ?? null,
    requestId: input.requestId ?? null,
    createdAt: input.now,
  });
  await recordAudit(tx, {
    action: input.audit,
    actorId: input.actorId,
    tenantId: input.tenantId,
    targetType: 'designer_link',
    targetId: input.linkId,
    metadata: {
      from: input.from,
      to,
      action: input.action,
      actorKind: input.actorKind,
      at: input.now.toISOString(),
      ...(input.reasonCodes?.length ? { reasons: input.reasonCodes } : {}),
      ...input.metadata,
    },
  });
  return to;
}

/** Envía los correos encolados; nunca rompe la respuesta (quedan para reintento). */
export function flushEmails(services: Services): void {
  if (!services.mailer) return;
  void deliverPendingEmails(services.db, services.mailer, services.now()).catch(
    (error: unknown) => {
      console.error('[email_outbox] envío fallido', error);
    },
  );
}

async function assertOwnFiles(tx: Tx, designerId: string, evidence: readonly EvidenceItem[]) {
  const ids = [...new Set(evidence.flatMap((e) => ('fileId' in e && e.fileId ? [e.fileId] : [])))];
  if (ids.length === 0) return;
  const rows = await tx
    .select({ id: designerEvidenceFiles.id })
    .from(designerEvidenceFiles)
    .where(
      and(eq(designerEvidenceFiles.designerId, designerId), inArray(designerEvidenceFiles.id, ids)),
    );
  if (rows.length !== ids.length) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: LINK_ERRORS.EVIDENCE_FILE_NOT_FOUND });
  }
}

async function lockTenant(tx: Tx, tenantId: string) {
  const [tenant] = await tx
    .select({
      id: tenants.id,
      name: tenants.name,
      contactEmail: tenants.contactEmail,
      approvalPolicy: tenants.approvalPolicy,
      linkRequirements: tenants.linkRequirements,
    })
    .from(tenants)
    .where(and(eq(tenants.id, tenantId), activeTenant()))
    .for('share');
  if (!tenant) {
    throw new TRPCError({ code: 'NOT_FOUND', message: LINK_ERRORS.TENANT_NOT_AVAILABLE });
  }
  return tenant;
}

const profileSnapshot = (user: AppUser, profile: LinkProfile) => ({
  ...profile,
  email: user.email,
  emailDomain: user.emailDomain,
});

export interface RequestResult {
  linkId: string;
  status: LinkStatus;
  evaluation: LinkEvaluation;
  attempt: number;
}

/**
 * Solicitud (o re-solicitud) del diseñador. En una transacción: valida tenant, cuenta,
 * elegibilidad (2 intentos, 15 días, definitivo), requisitos y corrección; guarda el
 * intento, evalúa la aprobación automática y notifica. Los bloqueos se auditan aparte.
 */
export async function requestLink(
  ctx: LinkCtx,
  designerId: string,
  input: { tenantId: string; profile: LinkProfile; evidence: EvidenceItem[] },
): Promise<RequestResult> {
  const { db } = ctx.services;
  const now = ctx.services.now();
  try {
    const result = await db.transaction(async (tx): Promise<RequestResult> => {
      const tenant = await lockTenant(tx, input.tenantId);
      const [designer] = await tx
        .select({ id: designers.id, status: designers.status })
        .from(designers)
        .where(eq(designers.id, designerId))
        .for('update');
      if (!designer || !isActiveDesignerStatus(designer.status)) {
        throw new TRPCError({ code: 'FORBIDDEN', message: LINK_ERRORS.DESIGNER_NOT_ACTIVE });
      }
      const [link] = await tx
        .select()
        .from(designerLinks)
        .where(and(eq(designerLinks.designerId, designerId), eq(designerLinks.tenantId, tenant.id)))
        .for('update');

      const eligibility = requestEligibility(link ?? null, now);
      if (!eligibility.allowed && eligibility.block) {
        throw new LinkBlocked(BLOCK_ERRORS[eligibility.block], {
          block: eligibility.block,
          attemptsUsed: eligibility.attemptsUsed,
          ...(eligibility.availableAt
            ? { availableAt: eligibility.availableAt.toISOString() }
            : {}),
        });
      }
      const missing = missingRequirements(tenant.linkRequirements, input.evidence);
      if (missing.length > 0) {
        throw new LinkBlocked(
          { code: 'BAD_REQUEST', message: LINK_ERRORS.REQUIREMENTS_NOT_MET },
          { block: 'REQUIREMENTS_NOT_MET', missing },
        );
      }
      await assertOwnFiles(tx, designerId, input.evidence);

      if (link?.status === 'rejected') {
        const [previous] = await tx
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
          .limit(1);
        if (previous) {
          const check = correctsRejection({
            reasons: link.rejectionCodes as RejectionReason[],
            previous: {
              profile: previous.profile as LinkProfile,
              evidence: previous.evidence as EvidenceItem[],
            },
            next: { profile: input.profile, evidence: input.evidence },
          });
          if (!check.ok) {
            throw new LinkBlocked(
              { code: 'BAD_REQUEST', message: LINK_ERRORS.NOT_CORRECTED },
              { block: 'NOT_CORRECTED', needs: check.needs },
            );
          }
        }
      }

      // Perfil del diseñador (se reutiliza para el siguiente tenant).
      await tx
        .update(designers)
        .set({
          fullName: input.profile.fullName,
          company: input.profile.company,
          website: input.profile.website ?? null,
          practiceType: input.profile.practiceType,
        })
        .where(eq(designers.id, designerId));

      const from: LinkState = link ? link.status : 'none';
      const action: LinkAction = link ? 're_request' : 'request';
      const attempt = (link?.attempts ?? 0) + 1;
      const linkFields = {
        status: 'pending' as const,
        attempts: attempt,
        lastAttemptAt: now,
        rejectionCodes: [],
        rejectionReason: null,
        approvedBy: null,
        approvedAt: null,
        statusChangedAt: now,
        statusChangedBy: ctx.user.id,
        reviewDueAt: new Date(now.getTime() + MANUAL_REVIEW_SLA_HOURS * HOUR),
      };
      let linkId: string;
      if (link) {
        await tx.update(designerLinks).set(linkFields).where(eq(designerLinks.id, link.id));
        linkId = link.id;
      } else {
        const [created] = await tx
          .insert(designerLinks)
          .values({ designerId, tenantId: tenant.id, source: 'request', ...linkFields })
          .returning({ id: designerLinks.id });
        if (!created) throw new Error('No se creó el vínculo');
        linkId = created.id;
      }

      const evaluation = evaluateLinkRequest({
        approvalPolicy: tenant.approvalPolicy,
        emailDomain: ctx.user.emailDomain,
        profile: input.profile,
        evidence: input.evidence,
      });
      const [request] = await tx
        .insert(designerLinkRequests)
        .values({
          tenantId: tenant.id,
          linkId,
          attemptNo: attempt,
          source: 'request',
          profileJson: profileSnapshot(ctx.user, input.profile),
          evidenceJson: input.evidence,
          evaluationJson: evaluation,
          submittedAt: now,
        })
        .returning({ id: designerLinkRequests.id });

      let status = await writeTransition(tx, {
        linkId,
        tenantId: tenant.id,
        from,
        action,
        actorKind: 'designer',
        actorId: ctx.user.id,
        now,
        audit:
          action === 'request'
            ? AUDIT_ACTIONS.DESIGNER_LINK_REQUESTED
            : AUDIT_ACTIONS.DESIGNER_LINK_RE_REQUESTED,
        requestId: request?.id ?? null,
        metadata: { attempt, evaluation },
      });

      const members = await tenantMemberIds(tx, tenant.id);
      const payload = {
        linkId,
        designerName: input.profile.fullName,
        company: input.profile.company,
        tenantName: tenant.name,
      };
      if (evaluation.decision === 'auto_approve') {
        status = await writeTransition(tx, {
          linkId,
          tenantId: tenant.id,
          from: 'pending',
          action: 'auto_approve',
          actorKind: 'system',
          actorId: null,
          now,
          audit: AUDIT_ACTIONS.DESIGNER_LINK_AUTO_APPROVED,
          reasonCodes: [],
          requestId: request?.id ?? null,
          metadata: { policy: tenant.approvalPolicy },
        });
        await tx
          .update(designerLinks)
          .set({
            status,
            approvedAt: now,
            approvedBy: null,
            statusChangedAt: now,
            statusChangedBy: null,
            reviewDueAt: null,
          })
          .where(eq(designerLinks.id, linkId));
        await notifyUsers(tx, members, {
          kind: NOTIFICATION_KINDS.LINK_AUTO_APPROVED,
          aboutTenantId: tenant.id,
          payload,
        });
        await notifyUsers(tx, [ctx.user.id], {
          kind: NOTIFICATION_KINDS.LINK_APPROVED,
          aboutTenantId: tenant.id,
          payload,
        });
        await enqueueEmail(tx, {
          to: tenant.contactEmail,
          template: EMAIL_TEMPLATES.LINK_AUTO_APPROVED,
          payload: { ...payload, url: appPath(ctx.services, '/designers') },
        });
      } else {
        await notifyUsers(tx, members, {
          kind: NOTIFICATION_KINDS.LINK_REQUESTED,
          aboutTenantId: tenant.id,
          payload: { ...payload, reasons: evaluation.reasons },
        });
        await enqueueEmail(tx, {
          to: tenant.contactEmail,
          template: EMAIL_TEMPLATES.LINK_REQUESTED,
          payload: { ...payload, url: appPath(ctx.services, `/designers?link=${linkId}`) },
        });
      }
      return { linkId, status, evaluation, attempt };
    });
    flushEmails(ctx.services);
    return result;
  } catch (error) {
    if (error instanceof LinkBlocked) {
      // Cada intento queda en audit_log, también los bloqueados.
      await recordAudit(db, {
        action: AUDIT_ACTIONS.DESIGNER_LINK_REQUEST_BLOCKED,
        actorId: ctx.user.id,
        tenantId: input.tenantId,
        targetType: 'designer',
        targetId: designerId,
        metadata: { ...error.detail, at: now.toISOString() },
      });
      throw new TRPCError(error.error);
    }
    throw error;
  }
}

export type DecideInput =
  | { action: 'approve'; linkId: string }
  | { action: 'reject'; linkId: string; reasons: RejectionReason[]; note?: string }
  | { action: 'reject_definitively'; linkId: string; fraudDescription: string };

const DECISION_AUDIT: Record<DecideInput['action'], AuditAction> = {
  approve: AUDIT_ACTIONS.DESIGNER_LINK_APPROVE,
  reject: AUDIT_ACTIONS.DESIGNER_LINK_REJECTED,
  reject_definitively: AUDIT_ACTIONS.DESIGNER_LINK_DEFINITIVELY_REJECTED,
};

/**
 * Decisión del tenant (o de un admin de plataforma). Vínculo de otro tenant → NOT_FOUND (no
 * revela que existe). Transición inválida para el estado actual → CONFLICT.
 */
export async function decideLink(ctx: LinkCtx, input: DecideInput) {
  const now = ctx.services.now();
  const actorKind: LinkActorKind = ctx.user.role === 'admin' ? 'admin' : 'tenant';
  const result = await ctx.services.db.transaction(async (tx) => {
    const scope =
      ctx.user.role === 'admin' ? undefined : eq(designerLinks.tenantId, ctx.user.tenantId ?? '');
    const [link] = await tx
      .select({
        id: designerLinks.id,
        tenantId: designerLinks.tenantId,
        status: designerLinks.status,
        designerId: designerLinks.designerId,
        designerStatus: designers.status,
        designerUserId: designers.userId,
        designerName: designers.fullName,
        designerEmail: users.email,
        tenantName: tenants.name,
      })
      .from(designerLinks)
      .innerJoin(designers, eq(designers.id, designerLinks.designerId))
      .innerJoin(users, eq(users.id, designers.userId))
      .innerJoin(tenants, eq(tenants.id, designerLinks.tenantId))
      .where(and(eq(designerLinks.id, input.linkId), scope))
      .for('update', { of: designerLinks });
    if (!link) throw new TRPCError({ code: 'NOT_FOUND', message: 'Vínculo no encontrado' });
    // Compatibilidad (Prompt 03): aprobar algo ya resuelto responde NOT_FOUND.
    if (input.action === 'approve' && link.status !== 'pending') {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Vínculo no encontrado' });
    }
    try {
      nextLinkStatus(link.status, input.action, actorKind);
    } catch {
      throw new TRPCError({ code: 'CONFLICT', message: LINK_ERRORS.INVALID_TRANSITION });
    }
    if (input.action === 'approve' && !isActiveDesignerStatus(link.designerStatus)) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: LINK_ERRORS.DESIGNER_NOT_ACTIVE });
    }

    const reasonCodes =
      input.action === 'reject'
        ? [...new Set(input.reasons)]
        : input.action === 'reject_definitively'
          ? ['fraud']
          : [];
    const note =
      input.action === 'reject'
        ? (input.note ?? null)
        : input.action === 'reject_definitively'
          ? input.fraudDescription
          : null;

    const status = await writeTransition(tx, {
      linkId: link.id,
      tenantId: link.tenantId,
      from: link.status,
      action: input.action,
      actorKind,
      actorId: ctx.user.id,
      now,
      audit: DECISION_AUDIT[input.action],
      reasonCodes,
      note,
      metadata: { designerId: link.designerId },
    });
    await tx
      .update(designerLinks)
      .set({
        status,
        statusChangedAt: now,
        statusChangedBy: ctx.user.id,
        reviewDueAt: null,
        ...(status === 'approved'
          ? { approvedBy: ctx.user.id, approvedAt: now, rejectionCodes: [], rejectionReason: null }
          : { rejectionCodes: reasonCodes, rejectionReason: note }),
      })
      .where(eq(designerLinks.id, link.id));

    const payload = {
      linkId: link.id,
      tenantName: link.tenantName,
      designerName: link.designerName ?? link.designerEmail,
      reasons: reasonCodes,
    };
    const kind =
      status === 'approved'
        ? NOTIFICATION_KINDS.LINK_APPROVED
        : status === 'rejected'
          ? NOTIFICATION_KINDS.LINK_REJECTED
          : NOTIFICATION_KINDS.LINK_DEFINITIVELY_REJECTED;
    await notifyUsers(tx, [link.designerUserId], { kind, aboutTenantId: link.tenantId, payload });
    await enqueueEmail(tx, {
      to: link.designerEmail,
      template: EMAIL_TEMPLATES.LINK_DECIDED,
      payload: {
        tenantName: link.tenantName,
        designerName: payload.designerName,
        outcome: status === 'approved' ? 'approved' : 'not approved',
        url: appPath(ctx.services, '/links'),
      },
    });
    return { id: link.id, status };
  });
  flushEmails(ctx.services);
  return result;
}

// ── Invitaciones ────────────────────────────────────────────────────────────────────────

export const INVITATION_TTL_DAYS = 14;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createInvitation(
  ctx: LinkCtx & { tenantId: string },
  input: { email?: string },
): Promise<{ id: string; url: string; expiresAt: Date }> {
  const now = ctx.services.now();
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_DAYS * 24 * HOUR);
  const email = input.email?.toLowerCase();
  const url = appPath(ctx.services, `/invite/${token}`);
  const result = await ctx.services.db.transaction(async (tx) => {
    const [tenant] = await tx
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, ctx.tenantId));
    const [row] = await tx
      .insert(designerInvitations)
      .values({
        tenantId: ctx.tenantId,
        email: email ?? null,
        tokenHash: hashToken(token),
        createdBy: ctx.user.id,
        expiresAt,
        multiUse: email === undefined,
      })
      .returning({ id: designerInvitations.id });
    if (!row) throw new Error('No se creó la invitación');
    if (email) {
      await enqueueEmail(tx, {
        to: email,
        template: EMAIL_TEMPLATES.INVITATION,
        payload: { tenantName: tenant?.name ?? '', url },
      });
    }
    await recordAudit(tx, {
      action: AUDIT_ACTIONS.DESIGNER_INVITATION_CREATED,
      actorId: ctx.user.id,
      tenantId: ctx.tenantId,
      targetType: 'designer_invitation',
      targetId: row.id,
      metadata: { byEmail: email !== undefined, expiresAt: expiresAt.toISOString() },
    });
    return { id: row.id, url, expiresAt };
  });
  flushEmails(ctx.services);
  return result;
}

/** Invitación vigente por token (o null). No revela por qué no es válida. */
export async function findInvitation(db: AppDatabase | Tx, token: string, now: Date) {
  const [row] = await db
    .select({
      id: designerInvitations.id,
      tenantId: designerInvitations.tenantId,
      tenantName: tenants.name,
      email: designerInvitations.email,
      expiresAt: designerInvitations.expiresAt,
      multiUse: designerInvitations.multiUse,
      uses: designerInvitations.uses,
    })
    .from(designerInvitations)
    .innerJoin(tenants, eq(tenants.id, designerInvitations.tenantId))
    .where(
      and(
        eq(designerInvitations.tokenHash, hashToken(token)),
        isNull(designerInvitations.revokedAt),
        activeTenant(),
      ),
    )
    .limit(1);
  if (!row || row.expiresAt <= now || (!row.multiUse && row.uses > 0)) return null;
  return row;
}

/**
 * El diseñador acepta una invitación: crea (o reabre, si estaba rechazado) el vínculo en
 * `pending` para revisión del tenant. No cuenta como intento. Rechazo definitivo: bloqueado.
 */
export async function acceptInvitation(
  ctx: LinkCtx,
  designerId: string,
  input: { token: string; profile: LinkProfile; evidence: EvidenceItem[] },
): Promise<{ linkId: string; status: LinkStatus }> {
  const now = ctx.services.now();
  const result = await ctx.services.db.transaction(async (tx) => {
    const invitation = await findInvitation(tx, input.token, now);
    if (
      !invitation ||
      (invitation.email !== null && invitation.email !== ctx.user.email.toLowerCase())
    ) {
      throw new TRPCError({ code: 'NOT_FOUND', message: LINK_ERRORS.INVITATION_INVALID });
    }
    const [designer] = await tx
      .select({ status: designers.status })
      .from(designers)
      .where(eq(designers.id, designerId))
      .for('update');
    if (!designer || !isActiveDesignerStatus(designer.status)) {
      throw new TRPCError({ code: 'FORBIDDEN', message: LINK_ERRORS.DESIGNER_NOT_ACTIVE });
    }
    await assertOwnFiles(tx, designerId, input.evidence);
    const [link] = await tx
      .select()
      .from(designerLinks)
      .where(
        and(
          eq(designerLinks.designerId, designerId),
          eq(designerLinks.tenantId, invitation.tenantId),
        ),
      )
      .for('update');
    if (link && (link.status === 'pending' || link.status === 'approved')) {
      return { linkId: link.id, status: link.status };
    }
    if (link?.status === 'definitively_rejected' || link?.status === 'revoked') {
      throw new TRPCError({ code: 'FORBIDDEN', message: LINK_ERRORS.DEFINITIVELY_REJECTED });
    }

    await tx
      .update(designers)
      .set({
        fullName: input.profile.fullName,
        company: input.profile.company,
        website: input.profile.website ?? null,
        practiceType: input.profile.practiceType,
      })
      .where(eq(designers.id, designerId));

    const fields = {
      status: 'pending' as const,
      rejectionCodes: [],
      rejectionReason: null,
      statusChangedAt: now,
      statusChangedBy: ctx.user.id,
      reviewDueAt: new Date(now.getTime() + MANUAL_REVIEW_SLA_HOURS * HOUR),
    };
    let linkId: string;
    if (link) {
      await tx.update(designerLinks).set(fields).where(eq(designerLinks.id, link.id));
      linkId = link.id;
    } else {
      const [created] = await tx
        .insert(designerLinks)
        .values({ designerId, tenantId: invitation.tenantId, source: 'invitation', ...fields })
        .returning({ id: designerLinks.id });
      if (!created) throw new Error('No se creó el vínculo');
      linkId = created.id;
    }
    const evaluation: LinkEvaluation = {
      ...evaluateLinkRequest({
        approvalPolicy: 'manual',
        emailDomain: ctx.user.emailDomain,
        profile: input.profile,
        evidence: input.evidence,
      }),
      decision: 'manual_review',
      reasons: ['invitation'],
    };
    const [request] = await tx
      .insert(designerLinkRequests)
      .values({
        tenantId: invitation.tenantId,
        linkId,
        attemptNo: 0,
        source: 'invitation',
        profileJson: profileSnapshot(ctx.user, input.profile),
        evidenceJson: input.evidence,
        evaluationJson: evaluation,
        submittedAt: now,
      })
      .returning({ id: designerLinkRequests.id });
    await tx
      .update(designerInvitations)
      .set({ uses: sql`${designerInvitations.uses} + 1` })
      .where(eq(designerInvitations.id, invitation.id));
    const status = await writeTransition(tx, {
      linkId,
      tenantId: invitation.tenantId,
      from: link ? link.status : 'none',
      action: 'accept_invitation',
      actorKind: 'designer',
      actorId: ctx.user.id,
      now,
      audit: AUDIT_ACTIONS.DESIGNER_INVITATION_ACCEPTED,
      requestId: request?.id ?? null,
      metadata: { invitationId: invitation.id },
    });
    const members = await tenantMemberIds(tx, invitation.tenantId);
    await notifyUsers(tx, members, {
      kind: NOTIFICATION_KINDS.LINK_REQUESTED,
      aboutTenantId: invitation.tenantId,
      payload: {
        linkId,
        designerName: input.profile.fullName,
        company: input.profile.company,
        tenantName: invitation.tenantName,
        reasons: ['invitation'],
      },
    });
    return { linkId, status };
  });
  flushEmails(ctx.services);
  return result;
}
