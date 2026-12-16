import { desc, eq, schema } from '@gocattalog/db';

import { getDemoServices, isDemoMode } from '@/server/demo';
import { escapeHtml } from '@/server/quote-email';

export const runtime = 'nodejs';

/**
 * SOLO modo demo (GOCATTALOG_DEMO=1): bandeja de salida local para ver los correos encolados
 * (la demo no envía nada). /api/demo/outbox lista; ?id=<uuid> muestra el HTML de uno.
 * Fuera de la demo responde 404 siempre (también en producción).
 */
export async function GET(req: Request) {
  if (!isDemoMode()) return new Response('No encontrado', { status: 404 });
  const { db } = await getDemoServices();
  const id = new URL(req.url).searchParams.get('id');
  const headers = {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    // El HTML del correo se muestra tal cual: sin scripts ni recursos de terceros.
    'content-security-policy':
      "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'",
  };
  if (id && /^[0-9a-f-]{36}$/i.test(id)) {
    const [row] = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.id, id))
      .limit(1);
    const payload = (row?.payloadJson ?? {}) as { html?: unknown; text?: unknown };
    const html =
      typeof payload.html === 'string'
        ? payload.html
        : `<pre>${escapeHtml(typeof payload.text === 'string' ? payload.text : JSON.stringify(payload, null, 2))}</pre>`;
    return new Response(html, { status: row ? 200 : 404, headers });
  }
  const rows = await db
    .select({
      id: schema.emailOutbox.id,
      to: schema.emailOutbox.toEmail,
      template: schema.emailOutbox.template,
      status: schema.emailOutbox.status,
      createdAt: schema.emailOutbox.createdAt,
      payload: schema.emailOutbox.payloadJson,
    })
    .from(schema.emailOutbox)
    .orderBy(desc(schema.emailOutbox.createdAt))
    .limit(50);
  const items = rows
    .map((r) => {
      const p = (r.payload ?? {}) as { subject?: unknown; attachments?: unknown };
      const subject = typeof p.subject === 'string' ? p.subject : r.template;
      const files = Array.isArray(p.attachments) ? p.attachments.length : 0;
      return `<tr><td>${escapeHtml(r.createdAt.toISOString())}</td><td>${escapeHtml(r.to)}</td><td>${escapeHtml(r.template)}</td><td><a href="?id=${r.id}">${escapeHtml(subject)}</a></td><td>${String(files)}</td><td>${escapeHtml(r.status)}</td></tr>`;
    })
    .join('');
  return new Response(
    `<!DOCTYPE html><meta charset="utf-8"><title>Outbox (demo)</title><body style="font-family:sans-serif"><h1>email_outbox (demo)</h1><table border="1" cellpadding="6" cellspacing="0"><tr><th>Fecha</th><th>Para</th><th>Plantilla</th><th>Asunto</th><th>Adjuntos</th><th>Estado</th></tr>${items}</table></body>`,
    { headers },
  );
}
