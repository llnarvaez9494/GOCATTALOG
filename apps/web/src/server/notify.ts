import { and, asc, eq, inArray, schema, sql, type AppDatabase } from '@gocattalog/db';
import { z } from 'zod';

import type { Services } from './trpc';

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
  /** Prompt 22: cotización recibida (dealer destino o, sin dealer, el fabricante). */
  QUOTE_SUBMITTED: 'quote.submitted',
  /** Prompt 22: consulta "Hablar con un especialista". */
  SPECIALIST_INQUIRY: 'specialist.inquiry_created',
} as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[keyof typeof NOTIFICATION_KINDS];

export const EMAIL_TEMPLATES = {
  LINK_REQUESTED: 'designer_link_requested',
  LINK_AUTO_APPROVED: 'designer_link_auto_approved',
  LINK_DECIDED: 'designer_link_decided',
  INVITATION: 'designer_invitation',
  /** Prompt 22: correos PRE-RENDERIZADOS (HTML + texto + adjuntos), ver PrerenderedEmail. */
  QUOTE_DESIGNER: 'quote_submitted_designer',
  QUOTE_RECIPIENT: 'quote_submitted_recipient',
  SPECIALIST_INQUIRY: 'specialist_inquiry',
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

/**
 * Correo ya redactado al encolar (Prompt 22): el detalle de una cotización es un snapshot de
 * ese momento (precios, links firmados con su TTL). Los adjuntos viajan como CLAVES de storage
 * privado (renders del Finder); los bytes se leen al enviar.
 */
export const prerenderedEmailSchema = z.object({
  subject: z.string().min(1).max(300),
  text: z.string().max(300_000),
  html: z.string().max(1_000_000),
  attachments: z
    .array(
      z.object({
        key: z.string().min(1).max(300),
        filename: z.string().min(1).max(120),
        contentType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
      }),
    )
    .max(10)
    .default([]),
});
export type PrerenderedEmail = z.infer<typeof prerenderedEmailSchema>;

const PRERENDERED_TEMPLATES: ReadonlySet<string> = new Set([
  EMAIL_TEMPLATES.QUOTE_DESIGNER,
  EMAIL_TEMPLATES.QUOTE_RECIPIENT,
  EMAIL_TEMPLATES.SPECIALIST_INQUIRY,
]);

/** Encola un correo pre-renderizado; devuelve el id de la fila de email_outbox. */
export async function enqueuePrerenderedEmail(
  db: Writer,
  input: { to: string; template: EmailTemplate; email: PrerenderedEmail },
): Promise<string> {
  if (!PRERENDERED_TEMPLATES.has(input.template)) {
    throw new Error(`La plantilla ${input.template} no es pre-renderizada`);
  }
  const email = prerenderedEmailSchema.parse(input.email);
  const [row] = await db
    .insert(schema.emailOutbox)
    .values({ toEmail: input.to.toLowerCase(), template: input.template, payloadJson: email })
    .returning({ id: schema.emailOutbox.id });
  if (!row) throw new Error('email_outbox no devolvió la fila');
  return row.id;
}

/** Usuarios (fabricante/dealer) de un tenant: reciben las notificaciones del tenant. */
export async function tenantMemberIds(
  db: Pick<AppDatabase, 'select'>,
  tenantId: string,
): Promise<string[]> {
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

export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Uint8Array;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  /** Prompt 22: cuerpo HTML (tabla inline de la cotización). */
  html?: string;
  /** Prompt 22: imágenes adjuntas (renders del Finder). */
  attachments?: EmailAttachment[];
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
          ...(email.html ? { html: email.html } : {}),
          ...(email.attachments?.length
            ? {
                attachments: email.attachments.map((a) => ({
                  filename: a.filename,
                  content: Buffer.from(a.content).toString('base64'),
                  content_type: a.contentType,
                })),
              }
            : {}),
        }),
      });
      if (!res.ok) throw new Error(`Resend respondió ${String(res.status)}`);
    },
  };
}

const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/** Texto de cada plantilla (inglés: los tenants son de EE. UU.; sin HTML ni datos sensibles). */
export function renderEmail(
  template: string,
  payload: Record<string, unknown>,
): {
  subject: string;
  text: string;
  html?: string;
  attachments?: PrerenderedEmail['attachments'];
} | null {
  if (PRERENDERED_TEMPLATES.has(template)) {
    const parsed = prerenderedEmailSchema.safeParse(payload);
    return parsed.success ? parsed.data : null;
  }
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

/** Límites de adjuntos al enviar (Resend acepta 40 MB por correo). */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS_TOTAL_BYTES = 20 * 1024 * 1024;

export type AttachmentLoader = (key: string) => Promise<Uint8Array | null>;

/** Lee los adjuntos que existan y quepan; uno que falta o es enorme se omite (no bloquea). */
async function loadAttachments(
  refs: PrerenderedEmail['attachments'] | undefined,
  load: AttachmentLoader | undefined,
): Promise<EmailAttachment[]> {
  if (!refs?.length || !load) return [];
  const out: EmailAttachment[] = [];
  let total = 0;
  for (const ref of refs) {
    // null = el archivo ya no existe (se omite); un error de lectura se propaga y el correo
    // queda pendiente para reintento (no sale diciendo "adjuntamos" sin el adjunto).
    const bytes = await load(ref.key);
    if (!bytes || bytes.byteLength > MAX_ATTACHMENT_BYTES) continue;
    if (total + bytes.byteLength > MAX_ATTACHMENTS_TOTAL_BYTES) break;
    total += bytes.byteLength;
    out.push({ filename: ref.filename, contentType: ref.contentType, content: bytes });
  }
  return out;
}

/**
 * Envía los correos pendientes (los más antiguos primero). Bloquea con SKIP LOCKED para que
 * dos procesos no manden el mismo correo. Devuelve cuántos se enviaron.
 */
export async function deliverPendingEmails(
  db: AppDatabase,
  mailer: Mailer,
  now: Date,
  limit = 20,
  options: { loadAttachment?: AttachmentLoader } = {},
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
        const { attachments: refs, ...body } = rendered;
        const attachments = await loadAttachments(refs, options.loadAttachment);
        await mailer.send({
          to: row.toEmail,
          ...body,
          ...(attachments.length > 0 ? { attachments } : {}),
        });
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

/**
 * Envía los correos encolados sin bloquear la respuesta (quedan para reintento si falla). Sin
 * mailer (producción sin RESEND_API_KEY) no hace nada: los correos esperan en email_outbox al
 * worker. Los adjuntos (renders) se leen del storage privado de fotos.
 */
export function flushEmails(services: Services): void {
  if (!services.mailer) return;
  void deliverPendingEmails(services.db, services.mailer, services.now(), 20, {
    loadAttachment: (key) => services.spacePhotos.read(key),
  }).catch((error: unknown) => {
    console.error('[email_outbox] envío fallido', error);
  });
}
