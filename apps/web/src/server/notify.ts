import { and, asc, eq, inArray, schema, sql, type AppDatabase } from '@gocattalog/db';

/**
 * Notificaciones (Prompt 09.5): en la app (tabla `notifications`, por usuario) y por correo
 * con el patrón outbox: el correo se ENCOLA en la misma transacción que el cambio de estado
 * (`email_outbox`) y se envía después con `deliverPendingEmails`. Si la transacción se
 * revierte, no sale ningún correo; si el proveedor falla, el correo queda para reintento.
 */

export const NOTIFICATION_KINDS = {
  LINK_REQUESTED: 'designer_link.requested',
  LINK_AUTO_APPROVED: 'designer_link.auto_approved',
  LINK_APPROVED: 'designer_link.approved',
  LINK_REJECTED: 'designer_link.rejected',
  LINK_DEFINITIVELY_REJECTED: 'designer_link.definitively_rejected',
} as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[keyof typeof NOTIFICATION_KINDS];

export const EMAIL_TEMPLATES = {
  LINK_REQUESTED: 'designer_link_requested',
  LINK_AUTO_APPROVED: 'designer_link_auto_approved',
  LINK_DECIDED: 'designer_link_decided',
  INVITATION: 'designer_invitation',
} as const;
export type EmailTemplate = (typeof EMAIL_TEMPLATES)[keyof typeof EMAIL_TEMPLATES];

type Writer = Pick<AppDatabase, 'insert'>;

export async function notifyUsers(
  db: Writer,
  userIds: readonly string[],
  input: { kind: NotificationKind; aboutTenantId: string | null; payload: Record<string, unknown> },
): Promise<void> {
  if (userIds.length === 0) return;
  await db.insert(schema.notifications).values(
    userIds.map((userId) => ({
      userId,
      aboutTenantId: input.aboutTenantId,
      kind: input.kind,
      payloadJson: input.payload,
    })),
  );
}

export async function enqueueEmail(
  db: Writer,
  input: { to: string; template: EmailTemplate; payload: Record<string, string | number | null> },
): Promise<void> {
  await db.insert(schema.emailOutbox).values({
    toEmail: input.to.toLowerCase(),
    template: input.template,
    payloadJson: input.payload,
  });
}

/** Usuarios (fabricante/dealer) de un tenant: reciben las notificaciones del tenant. */
export async function tenantMemberIds(db: AppDatabase, tenantId: string): Promise<string[]> {
  const rows = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.tenantId, tenantId),
        inArray(schema.users.role, ['manufacturer', 'dealer']),
      ),
    );
  return rows.map((r) => r.id);
}

// ── Envío ───────────────────────────────────────────────────────────────────────────────

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(email: OutgoingEmail): Promise<void>;
}

/** Mailer de demo y tests: no envía nada, guarda lo "enviado". */
export function createMemoryMailer(): Mailer & { sent: OutgoingEmail[] } {
  const sent: OutgoingEmail[] = [];
  return {
    sent,
    send(email) {
      sent.push(email);
      return Promise.resolve();
    },
  };
}

/** Resend (https://resend.com) por HTTP; sin SDK. Requiere RESEND_API_KEY y EMAIL_FROM. */
export function createResendMailer(options: {
  apiKey: string;
  from: string;
  fetch?: typeof fetch;
}): Mailer {
  const http = options.fetch ?? fetch;
  return {
    async send(email) {
      const res = await http('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: options.from,
          to: [email.to],
          subject: email.subject,
          text: email.text,
        }),
      });
      if (!res.ok) throw new Error(`Resend respondió ${String(res.status)}`);
    },
  };
}

const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/** Texto de cada plantilla (inglés: los tenants son de EE. UU.; sin HTML ni datos sensibles). */
export function renderEmail(template: string, payload: Record<string, unknown>) {
  const tenant = str(payload.tenantName);
  const designer = str(payload.designerName);
  const url = str(payload.url);
  switch (template) {
    case EMAIL_TEMPLATES.LINK_REQUESTED:
      return {
        subject: `New trade access request from ${designer}`,
        text: `${designer} (${str(payload.company)}) asked for trade access to ${tenant}.\nPlease review it within 24 hours: ${url}`,
      };
    case EMAIL_TEMPLATES.LINK_AUTO_APPROVED:
      return {
        subject: `${designer} now has trade access`,
        text: `${designer} (${str(payload.company)}) was approved automatically: corporate email domain and complete evidence.\nReview: ${url}`,
      };
    case EMAIL_TEMPLATES.LINK_DECIDED:
      return {
        subject: `Your trade access request to ${tenant}: ${str(payload.outcome)}`,
        text: `${tenant} reviewed your request. Result: ${str(payload.outcome)}.\nDetails: ${url}`,
      };
    case EMAIL_TEMPLATES.INVITATION:
      return {
        subject: `${tenant} invites you to connect on Gocattalog`,
        text: `${tenant} invited you to request trade access to their catalog.\nAccept the invitation: ${url}`,
      };
    default:
      return null;
  }
}

export const OUTBOX_MAX_ATTEMPTS = 5;

/**
 * Envía los correos pendientes (los más antiguos primero). Bloquea con SKIP LOCKED para que
 * dos procesos no manden el mismo correo. Devuelve cuántos se enviaron.
 */
export async function deliverPendingEmails(
  db: AppDatabase,
  mailer: Mailer,
  now: Date,
  limit = 20,
): Promise<{ sent: number; failed: number }> {
  const { emailOutbox } = schema;
  let sent = 0;
  let failed = 0;
  await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(emailOutbox)
      .where(eq(emailOutbox.status, 'pending'))
      .orderBy(asc(emailOutbox.createdAt))
      .limit(limit)
      .for('update', { skipLocked: true });
    for (const row of rows) {
      const rendered = renderEmail(row.template, row.payloadJson as Record<string, unknown>);
      try {
        if (!rendered) throw new Error(`Plantilla desconocida: ${row.template}`);
        await mailer.send({ to: row.toEmail, ...rendered });
        await tx
          .update(emailOutbox)
          .set({ status: 'sent', sentAt: now, attempts: sql`${emailOutbox.attempts} + 1` })
          .where(eq(emailOutbox.id, row.id));
        sent += 1;
      } catch (error) {
        const attempts = row.attempts + 1;
        await tx
          .update(emailOutbox)
          .set({
            attempts,
            status: attempts >= OUTBOX_MAX_ATTEMPTS ? 'failed' : 'pending',
            lastError: (error instanceof Error ? error.message : String(error)).slice(0, 500),
          })
          .where(eq(emailOutbox.id, row.id));
        failed += 1;
      }
    }
  });
  return { sent, failed };
}
