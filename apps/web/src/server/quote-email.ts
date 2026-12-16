import { and, asc, desc, eq, inArray, isNotNull, schema, sql } from '@gocattalog/db';
import {
  centsToMoney,
  moneyToCents,
  parseBranding,
  type Locale,
  type ServiceTier,
} from '@gocattalog/domain';
import { MESSAGES } from '@gocattalog/ui/i18n-config';
import { createTranslator } from 'next-intl';

import { assetLinkUrl, ASSET_LINK_TTL_SECONDS } from './asset-links';
import { AUDIT_ACTIONS, recordAudit } from './audit';
import type { Tx } from './cart';
import {
  EMAIL_TEMPLATES,
  enqueuePrerenderedEmail,
  NOTIFICATION_KINDS,
  notifyUsers,
  tenantMemberIds,
  type PrerenderedEmail,
} from './notify';
import type { Services } from './trpc';

/**
 * Correo de cotización (Prompt 22). Al ENVIAR una cotización (draft → submitted) salen, en la
 * misma transacción del checkout (patrón outbox):
 *
 * 1. Al diseñador: tabla HTML con marca del fabricante (logo y colores de branding_json),
 *    tier logístico y total, renders del Finder adjuntos (PNG/JPEG) y links FIRMADOS de 7 días
 *    a los assets del fabricante. Nunca lleva costos internos ni márgenes: solo los precios
 *    que el diseñador ya vio en el carrito.
 * 2. Al destinatario (dealer con vínculo aprobado, o el fabricante): notificación en el panel
 *    y correo con la misma tabla, los datos del diseñador y el desglose completo del servicio
 *    logístico; si el tier no es drop-off, el aviso "Generar Work Order para instalador".
 *
 * Ambos quedan en audit_log (quote.email_sent / quote.notification_sent). Sin PDF ni SIF.
 */

/** Assets del fabricante que se ofrecen en el correo (orden de la spec). CAD = DWG 3D. */
export const QUOTE_EMAIL_ASSET_TYPES = [
  'tear_sheet',
  'dwg_3d',
  'revit',
  'sketchup',
  'dwg',
  'bim',
  'price_list',
  '3d_model',
  'hi_res_images',
  'video',
  'presentation',
  'manual',
] as const;
export type QuoteEmailAssetType = (typeof QUOTE_EMAIL_ASSET_TYPES)[number];

/** Nombre a mostrar: el del perfil; si falta, el que escribió en el checkout; si no, su correo. */
const designerDisplayName = (d: QuoteEmailData['designer']) =>
  d.fullName ?? (d.contact?.name.trim() || null) ?? d.email;

/** Productos con sección de documentos en el correo (el resto: "ver en Gocattalog"). */
export const MAX_EMAIL_ASSET_PRODUCTS = 25;

/** Tope de renders adjuntos por correo (uno por línea como mucho). */
export const MAX_QUOTE_RENDERS = 6;

const RENDER_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
} as const satisfies Record<string, 'image/png' | 'image/jpeg'>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Escapa texto para HTML (contenido y atributos entre comillas dobles). */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Solo colores #rgb / #rrggbb en el CSS inline; cualquier otra cosa → el color por defecto. */
const safeColor = (value: string | undefined, fallback: string) =>
  value && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ? value : fallback;

/** 'es-MX' → 'es'; desconocido → 'en'. */
export function emailLocale(value: string | null | undefined): Locale {
  const base = (value ?? '').slice(0, 2).toLowerCase();
  return base === 'es' || base === 'fr' ? base : 'en';
}

const absolute = (services: Services, path: string) =>
  services.appUrl ? new URL(path, services.appUrl).toString() : path;

const readContact = (value: unknown): QuoteEmailData['designer']['contact'] => {
  if (!isRecord(value)) return null;
  const { name, email, company, state } = value;
  return typeof name === 'string' &&
    typeof email === 'string' &&
    typeof company === 'string' &&
    typeof state === 'string'
    ? { name, email, company, state }
    : null;
};

// ── Datos ────────────────────────────────────────────────────────────────────────────────

export interface QuoteEmailData {
  quote: {
    id: string;
    ref: string;
    currency: string;
    total: string;
    serviceTier: ServiceTier;
    installationCostCents: number;
    subtotalCents: number;
    units: number;
    submittedAt: Date;
    boardId: string | null;
  };
  manufacturer: { id: string; name: string; branding: ReturnType<typeof parseBranding> };
  recipient: {
    kind: 'dealer' | 'manufacturer';
    tenantId: string;
    name: string;
    email: string | null;
    locale: Locale;
  };
  designer: {
    id: string;
    userId: string;
    email: string;
    fullName: string | null;
    company: string | null;
    status: string;
    linkStatus: string | null;
    /** Contacto del checkout (nombre, correo, empresa, estado/región) que escribió el diseñador. */
    contact: { name: string; email: string; company: string; state: string } | null;
  };
  service: {
    baseFeeCents: number | null;
    perItemFeeCents: number | null;
    leadTimeExtraDays: number | null;
  };
  lines: {
    id: string;
    productId: string;
    productName: string;
    sku: string | null;
    variantName: string | null;
    quantity: number;
    unitPrice: string;
    lineTotalCents: number;
    render: { key: string; filename: string; contentType: 'image/png' | 'image/jpeg' } | null;
  }[];
  products: {
    id: string;
    name: string;
    pendingFields: boolean;
    assets: { type: QuoteEmailAssetType; assetId: string | null }[];
  }[];
}

/** Lee todo lo que necesitan los dos correos (dentro de la transacción del checkout). */
export async function loadQuoteEmailData(tx: Tx, quoteId: string): Promise<QuoteEmailData> {
  const {
    quotes,
    quoteItems,
    tenants,
    designers,
    users,
    designerLinks,
    products,
    productSpecs,
    productAssets,
    tenantServicePricing,
    finderRenders,
    finderReplaceSessions,
    boards,
  } = schema;
  const [quote] = await tx
    .select({
      id: quotes.id,
      tenantId: quotes.tenantId,
      dealerId: quotes.dealerId,
      designerId: quotes.designerId,
      currency: quotes.currency,
      total: quotes.total,
      serviceTier: quotes.serviceTier,
      installationCostCents: quotes.installationCostCents,
      payloadJson: quotes.payloadJson,
      updatedAt: quotes.updatedAt,
    })
    .from(quotes)
    .where(eq(quotes.id, quoteId))
    .limit(1);
  if (!quote) throw new Error('Cotización inexistente');

  const tenantIds = [quote.tenantId, ...(quote.dealerId ? [quote.dealerId] : [])];
  const tenantRows = await tx
    .select({
      id: tenants.id,
      name: tenants.name,
      brandingJson: tenants.brandingJson,
      quoteEmail: tenants.quoteEmail,
      contactEmail: tenants.contactEmail,
      localeDefault: tenants.localeDefault,
    })
    .from(tenants)
    .where(inArray(tenants.id, tenantIds));
  const manufacturer = tenantRows.find((t) => t.id === quote.tenantId);
  if (!manufacturer) throw new Error('Fabricante inexistente');
  const recipientRow =
    (quote.dealerId ? tenantRows.find((t) => t.id === quote.dealerId) : undefined) ?? manufacturer;

  const [designer] = await tx
    .select({
      id: designers.id,
      userId: designers.userId,
      fullName: designers.fullName,
      company: designers.company,
      status: designers.status,
      email: users.email,
    })
    .from(designers)
    .innerJoin(users, eq(users.id, designers.userId))
    .where(eq(designers.id, quote.designerId))
    .limit(1);
  if (!designer) throw new Error('Diseñador inexistente');
  const [link] = await tx
    .select({ status: designerLinks.status })
    .from(designerLinks)
    .where(
      and(eq(designerLinks.designerId, designer.id), eq(designerLinks.tenantId, recipientRow.id)),
    )
    .limit(1);

  const items = await tx
    .select({
      id: quoteItems.id,
      productId: quoteItems.productId,
      variantId: quoteItems.variantId,
      productName: quoteItems.productName,
      variantName: quoteItems.variantName,
      quantity: quoteItems.quantity,
      unitPrice: quoteItems.unitPrice,
      sku: products.sku,
      productPending: products.pendingFields,
      specPending: productSpecs.pendingFields,
    })
    .from(quoteItems)
    .leftJoin(
      products,
      and(eq(products.id, quoteItems.productId), eq(products.tenantId, quoteItems.tenantId)),
    )
    .leftJoin(productSpecs, eq(productSpecs.productId, quoteItems.productId))
    .where(eq(quoteItems.quoteId, quote.id))
    .orderBy(asc(quoteItems.createdAt), asc(quoteItems.id));

  const productIds = [...new Set(items.map((i) => i.productId))];
  const assetRows = productIds.length
    ? await tx
        .select({
          id: productAssets.id,
          productId: productAssets.productId,
          type: productAssets.type,
          status: productAssets.status,
          fileUrl: productAssets.fileUrl,
        })
        .from(productAssets)
        .where(
          and(
            eq(productAssets.tenantId, quote.tenantId),
            inArray(productAssets.productId, productIds),
            inArray(productAssets.type, [...QUOTE_EMAIL_ASSET_TYPES]),
          ),
        )
    : [];

  // Renders del Finder: no hay FK render → ítem; se toma el último render exitoso del MISMO
  // diseñador con el mismo producto (mejor si es la misma variante). Guardados primero.
  const renderRows = productIds.length
    ? await tx
        .select({
          productId: finderReplaceSessions.productId,
          variantId: finderReplaceSessions.variantId,
          storageKey: finderRenders.storageKey,
        })
        .from(finderRenders)
        .innerJoin(finderReplaceSessions, eq(finderReplaceSessions.id, finderRenders.sessionId))
        .where(
          and(
            eq(finderRenders.designerId, designer.id),
            eq(finderReplaceSessions.designerId, designer.id),
            eq(finderRenders.status, 'succeeded'),
            isNotNull(finderRenders.storageKey),
            inArray(finderReplaceSessions.productId, productIds),
          ),
        )
        .orderBy(
          sql`${finderRenders.savedAt} desc nulls last`,
          desc(finderRenders.createdAt),
          desc(finderRenders.id),
        )
        .limit(200)
    : [];
  const usedRenders = new Set<string>();
  let renderCount = 0;
  const pickRender = (productId: string, variantId: string | null) => {
    if (renderCount >= MAX_QUOTE_RENDERS) return null;
    const candidates = renderRows.filter(
      (r) =>
        r.productId === productId &&
        r.storageKey !== null &&
        r.storageKey.startsWith(`${designer.id}/`) &&
        !usedRenders.has(r.storageKey),
    );
    // Preferencia: la misma variante; si no, uno del mismo producto (sesión sin variante u otra).
    const match =
      candidates.find((r) => variantId !== null && r.variantId === variantId) ??
      candidates.find((r) => r.variantId === null) ??
      candidates[0];
    const key = match?.storageKey;
    if (!key) return null;
    const ext = key.slice(key.lastIndexOf('.') + 1).toLowerCase();
    const contentType = ext in RENDER_TYPES ? RENDER_TYPES[ext as keyof typeof RENDER_TYPES] : null;
    if (!contentType) return null;
    usedRenders.add(key);
    renderCount += 1;
    return {
      key,
      filename: `render-${String(renderCount)}.${ext === 'jpeg' ? 'jpg' : ext}`,
      contentType,
    };
  };

  const lines = items.map((i) => ({
    id: i.id,
    productId: i.productId,
    productName: i.productName,
    sku: i.sku,
    variantName: i.variantName,
    quantity: i.quantity,
    unitPrice: i.unitPrice,
    lineTotalCents: i.quantity * moneyToCents(i.unitPrice),
    render: pickRender(i.productId, i.variantId),
  }));

  const productList: QuoteEmailData['products'] = [];
  for (const productId of productIds) {
    const first = items.find((i) => i.productId === productId);
    if (!first) continue;
    const pending = items.some(
      (i) =>
        i.productId === productId &&
        ((i.productPending ?? '') !== '' || (i.specPending ?? '') !== ''),
    );
    productList.push({
      id: productId,
      name: first.productName,
      pendingFields: pending,
      assets: QUOTE_EMAIL_ASSET_TYPES.map((type) => {
        const row = assetRows.find((a) => a.productId === productId && a.type === type);
        const available = row?.status === 'available' && Boolean(row.fileUrl);
        return { type, assetId: available ? row.id : null };
      }),
    });
  }

  const [pricing] = await tx
    .select({
      baseFeeCents: tenantServicePricing.baseFeeCents,
      perItemFeeCents: tenantServicePricing.perItemFeeCents,
      leadTimeExtraDays: tenantServicePricing.leadTimeExtraDays,
    })
    .from(tenantServicePricing)
    .where(
      and(
        eq(tenantServicePricing.tenantId, quote.tenantId),
        eq(tenantServicePricing.tier, quote.serviceTier),
        eq(tenantServicePricing.active, true),
      ),
    )
    .limit(1);

  const payload = isRecord(quote.payloadJson) ? quote.payloadJson : {};
  const checkout = isRecord(payload.checkout) ? payload.checkout : {};
  const rawBoard = payload.board_id ?? payload.boardId;
  let boardId: string | null = null;
  if (typeof rawBoard === 'string' && UUID_RE.test(rawBoard)) {
    // Solo un board del propio diseñador (nunca un id arbitrario guardado en el payload).
    const [board] = await tx
      .select({ id: boards.id })
      .from(boards)
      .where(and(eq(boards.id, rawBoard), eq(boards.designerId, designer.id)))
      .limit(1);
    boardId = board?.id ?? null;
  }
  const subtotalCents = lines.reduce((s, l) => s + l.lineTotalCents, 0);
  const units = lines.reduce((s, l) => s + l.quantity, 0);
  const submittedAt =
    typeof checkout.submittedAt === 'string' ? new Date(checkout.submittedAt) : quote.updatedAt;

  return {
    quote: {
      id: quote.id,
      ref: quote.id.slice(0, 8).toUpperCase(),
      currency: quote.currency,
      total: quote.total,
      serviceTier: quote.serviceTier,
      installationCostCents: quote.installationCostCents,
      subtotalCents,
      units,
      submittedAt,
      boardId,
    },
    manufacturer: {
      id: manufacturer.id,
      name: manufacturer.name,
      branding: parseBranding(manufacturer.brandingJson),
    },
    recipient: {
      kind: recipientRow.id === manufacturer.id ? 'manufacturer' : 'dealer',
      tenantId: recipientRow.id,
      name: recipientRow.name,
      email: recipientRow.quoteEmail ?? recipientRow.contactEmail,
      locale: emailLocale(recipientRow.localeDefault),
    },
    designer: {
      id: designer.id,
      userId: designer.userId,
      email: designer.email,
      fullName: designer.fullName,
      company: designer.company,
      status: designer.status,
      linkStatus: link?.status ?? null,
      contact: readContact(checkout.contact),
    },
    service: {
      baseFeeCents: pricing?.baseFeeCents ?? null,
      perItemFeeCents: pricing?.perItemFeeCents ?? null,
      leadTimeExtraDays: pricing?.leadTimeExtraDays ?? null,
    },
    lines,
    products: productList,
  };
}

// ── Render ───────────────────────────────────────────────────────────────────────────────

export type QuoteEmailAudience = 'designer' | 'recipient';

/**
 * Redacta un correo (HTML + texto + adjuntos). `designer` no incluye datos de contacto ni el
 * desglose interno de la tarifa; `recipient` sí (y el aviso de Work Order).
 */
export function renderQuoteEmail(
  services: Services,
  data: QuoteEmailData,
  audience: QuoteEmailAudience,
  locale: Locale,
  now: Date,
): PrerenderedEmail {
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'quoteEmail' });
  const money = (cents: number) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency: data.quote.currency }).format(
      cents / 100,
    );
  const date = (d: Date) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(d);
  const { branding } = data.manufacturer;
  const primary = safeColor(branding.primaryColor, '#1f2937');
  const accent = safeColor(branding.accentColor ?? branding.secondaryColor, primary);
  const logo =
    branding.logoUrl && (branding.logoUrl.startsWith('https://') || services.appUrl)
      ? absolute(services, branding.logoUrl)
      : null;
  const tierLabel = t(`tier.${data.quote.serviceTier}`);
  const serviceCost = money(data.quote.installationCostCents);
  const designerName = designerDisplayName(data.designer);
  const expiresAt = new Date(now.getTime() + ASSET_LINK_TTL_SECONDS * 1000);
  const e = escapeHtml;

  const text: string[] = [];
  const html: string[] = [];
  const subject =
    audience === 'designer'
      ? t('subjectDesigner', { ref: data.quote.ref, manufacturer: data.manufacturer.name })
      : t('subjectRecipient', { ref: data.quote.ref, designer: designerName });

  // Encabezado con la marca del fabricante.
  html.push(
    `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8"><title>${e(subject)}</title></head>`,
    `<body style="margin:0;padding:0;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1917">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f4"><tr><td align="center" style="padding:24px">`,
    `<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border:1px solid #e7e5e4">`,
    `<tr><td style="background:${primary};padding:20px 24px;color:#ffffff">`,
    logo
      ? `<img src="${e(logo)}" alt="${e(data.manufacturer.name)}" height="40" style="display:block;max-height:40px;border:0">`
      : `<span style="font-size:20px;font-weight:bold">${e(data.manufacturer.name)}</span>`,
    `</td></tr><tr><td style="padding:24px">`,
  );

  const greeting =
    audience === 'designer'
      ? t('greeting', { name: designerName })
      : t('greeting', { name: data.recipient.name });
  const intro =
    audience === 'designer'
      ? t('introDesigner', {
          manufacturer: data.manufacturer.name,
          recipient: data.recipient.name,
          ref: data.quote.ref,
          date: date(data.quote.submittedAt),
        })
      : t('introRecipient', {
          designer: designerName,
          manufacturer: data.manufacturer.name,
          ref: data.quote.ref,
          date: date(data.quote.submittedAt),
        });
  html.push(
    `<p style="margin:0 0 8px">${e(greeting)}</p>`,
    `<p style="margin:0 0 16px">${e(intro)}</p>`,
  );
  text.push(greeting, '', intro, '');

  // Destinatario: datos del diseñador y, si aplica, el servicio logístico destacado.
  if (audience === 'recipient') {
    const designerStatuses = MESSAGES[locale].quoteEmail.designerStatusValue as Record<
      string,
      string | undefined
    >;
    const linkStatuses = MESSAGES[locale].quoteEmail.linkStatusValue as Record<
      string,
      string | undefined
    >;
    const status = designerStatuses[data.designer.status] ?? data.designer.status;
    const linkStatus = data.designer.linkStatus
      ? t('linkStatus', {
          status: linkStatuses[data.designer.linkStatus] ?? data.designer.linkStatus,
        })
      : t('linkNone');
    const c = data.designer.contact;
    const rows: [string, string][] = [
      [t('designerName'), c?.name ?? designerName],
      [t('designerEmail'), c?.email ?? data.designer.email],
      [t('designerCompany'), c?.company ?? data.designer.company ?? '—'],
      [t('designerState'), c?.state ?? '—'],
      [t('designerAccount'), `${data.designer.email} · ${status} · ${linkStatus}`],
    ];
    html.push(
      `<h2 style="font-size:16px;margin:0 0 8px;color:${primary}">${e(t('designerTitle'))}</h2>`,
      `<table role="presentation" cellpadding="4" cellspacing="0" style="margin:0 0 16px;font-size:14px">`,
      ...rows.map(
        ([k, v]) =>
          `<tr><td style="color:#57534e;padding-right:12px">${e(k)}</td><td>${e(v)}</td></tr>`,
      ),
      `</table>`,
    );
    text.push(t('designerTitle'), ...rows.map(([k, v]) => `  ${k}: ${v}`), '');
    if (data.quote.serviceTier !== 'dropoff') {
      const headline = t('logisticsRequested', { tier: tierLabel, cost: serviceCost });
      const breakdown =
        data.service.baseFeeCents !== null && data.service.perItemFeeCents !== null
          ? t('serviceBreakdown', {
              base: money(data.service.baseFeeCents),
              perItem: money(data.service.perItemFeeCents),
              units: data.quote.units,
            })
          : '';
      const lead =
        data.service.leadTimeExtraDays !== null
          ? t('leadTime', { days: data.service.leadTimeExtraDays })
          : '';
      html.push(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px"><tr>`,
        `<td style="border-left:4px solid ${accent};background:#fef3c7;padding:12px 16px" data-testid="logistics-callout">`,
        `<strong>${e(headline)}</strong>`,
        breakdown || lead
          ? `<div style="font-size:13px;color:#44403c;margin-top:4px">${e([breakdown, lead].filter(Boolean).join(' · '))}</div>`
          : '',
        `<div style="margin-top:8px;font-weight:bold;color:#9a3412">⚑ ${e(t('workOrder'))}</div>`,
        `</td></tr></table>`,
      );
      text.push(`** ${headline} **`);
      if (breakdown || lead) text.push([breakdown, lead].filter(Boolean).join(' · '));
      text.push(`>> ${t('workOrder')}`, '');
    }
  }

  // Tabla de la cotización (la misma para los dos).
  const th = (label: string, align = 'left') =>
    `<th align="${align}" style="padding:8px;border-bottom:2px solid ${primary};font-size:12px;text-transform:uppercase;color:#57534e">${e(label)}</th>`;
  const td = (value: string, align = 'left') =>
    `<td align="${align}" style="padding:8px;border-bottom:1px solid #e7e5e4;font-size:14px;vertical-align:top">${value}</td>`;
  html.push(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 8px" data-testid="quote-table">`,
    `<tr>${th(t('colProduct'))}${th(t('colVariant'))}${th(t('colQty'), 'right')}${th(t('colUnit'), 'right')}${th(t('colSubtotal'), 'right')}</tr>`,
  );
  text.push(
    `${t('colProduct')} | ${t('colVariant')} | ${t('colQty')} | ${t('colUnit')} | ${t('colSubtotal')}`,
  );
  for (const line of data.lines) {
    const unit = money(moneyToCents(line.unitPrice));
    const subtotal = money(line.lineTotalCents);
    const productCell =
      `<strong>${e(line.productName)}</strong>` +
      (line.sku ? `<div style="font-size:12px;color:#78716c">SKU ${e(line.sku)}</div>` : '') +
      (line.render
        ? `<div style="font-size:12px;color:#78716c">📎 ${e(t('renderAttached', { file: line.render.filename }))}</div>`
        : '');
    html.push(
      `<tr>${td(productCell)}${td(e(line.variantName ?? '—'))}${td(String(line.quantity), 'right')}${td(e(unit), 'right')}${td(e(subtotal), 'right')}</tr>`,
    );
    text.push(
      `${line.productName}${line.sku ? ` (SKU ${line.sku})` : ''} | ${line.variantName ?? '—'} | ${String(line.quantity)} | ${unit} | ${subtotal}` +
        (line.render ? ` [${line.render.filename}]` : ''),
    );
  }
  const tierCell =
    e(t('serviceRow', { tier: tierLabel })) +
    (data.service.leadTimeExtraDays
      ? `<div style="font-size:12px;color:#78716c">${e(t('leadTime', { days: data.service.leadTimeExtraDays }))}</div>`
      : '');
  html.push(
    `<tr><td colspan="4" align="right" style="padding:8px;font-size:14px">${e(t('subtotal'))}</td><td align="right" style="padding:8px;font-size:14px">${e(money(data.quote.subtotalCents))}</td></tr>`,
    `<tr><td colspan="4" align="right" style="padding:8px;font-size:14px">${tierCell}</td><td align="right" style="padding:8px;font-size:14px" data-testid="service-cost">${e(serviceCost)}</td></tr>`,
    `<tr><td colspan="4" align="right" style="padding:8px;font-size:16px;font-weight:bold;border-top:2px solid ${primary}">${e(t('total'))}</td><td align="right" style="padding:8px;font-size:16px;font-weight:bold;border-top:2px solid ${primary}" data-testid="quote-total">${e(money(moneyToCents(data.quote.total)))}</td></tr>`,
    `</table>`,
  );
  text.push(
    `${t('subtotal')}: ${money(data.quote.subtotalCents)}`,
    `${t('serviceRow', { tier: tierLabel })}: ${serviceCost}`,
    `${t('total')}: ${money(moneyToCents(data.quote.total))}`,
    '',
  );

  const attachments = data.lines.flatMap((l) => (l.render ? [l.render] : []));
  if (attachments.length > 0) {
    const note = t('rendersAttached', { count: attachments.length });
    html.push(`<p style="font-size:13px;color:#57534e;margin:0 0 16px">${e(note)}</p>`);
    text.push(note, '');
  }

  // Assets del fabricante: links firmados (7 días) o "pendiente".
  if (data.products.length > 0) {
    html.push(
      `<h2 style="font-size:16px;margin:16px 0 4px;color:${primary}">${e(t('assetsTitle'))}</h2>`,
      `<p style="font-size:12px;color:#78716c;margin:0 0 8px">${e(t('assetsExpire', { date: date(expiresAt) }))}</p>`,
    );
    text.push(t('assetsTitle'), t('assetsExpire', { date: date(expiresAt) }));
    const assetT = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'assetType' });
    // Tamaño acotado: hasta MAX_EMAIL_ASSET_PRODUCTS productos, y los pendientes de cada uno en
    // UNA línea (un carrito de 200 líneas no puede romper el envío de la cotización).
    for (const product of data.products.slice(0, MAX_EMAIL_ASSET_PRODUCTS)) {
      html.push(
        `<h3 style="font-size:14px;margin:12px 0 4px">${e(product.name)}</h3>`,
        `<ul style="margin:0 0 8px;padding-left:20px;font-size:13px" data-testid="asset-list">`,
      );
      text.push(`- ${product.name}`);
      const pending: string[] = [];
      for (const asset of product.assets) {
        const label = assetT(asset.type);
        if (asset.assetId) {
          const url = assetLinkUrl(services, asset.assetId, now);
          html.push(`<li><a href="${e(url)}" style="color:${accent}">${e(label)}</a></li>`);
          text.push(`    ${label}: ${url}`);
        } else {
          pending.push(label);
        }
      }
      if (pending.length === 1) {
        const [label = ''] = pending;
        html.push(`<li style="color:#78716c">${e(label)} — <em>${e(t('assetPending'))}</em></li>`);
        text.push(`    ${label}: ${t('assetPending')}`);
      } else if (pending.length > 1) {
        const line = t('assetPendingList', { list: pending.join(', ') });
        html.push(`<li style="color:#78716c"><em>${e(line)}</em></li>`);
        text.push(`    ${line}`);
      }
      html.push(`</ul>`);
      if (product.pendingFields) {
        html.push(
          `<p style="font-size:12px;color:#9a3412;margin:0 0 8px">${e(t('fieldsPending'))}</p>`,
        );
        text.push(`    ${t('fieldsPending')}`);
      }
    }
    const more = data.products.length - MAX_EMAIL_ASSET_PRODUCTS;
    if (more > 0) {
      html.push(
        `<p style="font-size:12px;color:#78716c;margin:0 0 8px">${e(t('assetsMore', { count: more }))}</p>`,
      );
      text.push(t('assetsMore', { count: more }));
    }
    text.push('');
  }

  if (audience === 'designer' && data.quote.boardId) {
    const url = absolute(services, `/boards/${data.quote.boardId}`);
    html.push(
      `<p style="margin:16px 0"><a href="${e(url)}" style="color:${accent};font-weight:bold">${e(t('board'))}</a></p>`,
    );
    text.push(`${t('board')}: ${url}`, '');
  }

  const cta =
    audience === 'designer'
      ? absolute(services, `/quotes/${data.quote.id}`)
      : absolute(services, '/notifications');
  html.push(
    `<p style="margin:24px 0 0"><a href="${e(cta)}" style="display:inline-block;background:${primary};color:#ffffff;text-decoration:none;padding:10px 16px;font-weight:bold">${e(t('openInApp'))}</a></p>`,
    `</td></tr><tr><td style="padding:16px 24px;font-size:12px;color:#78716c;border-top:1px solid #e7e5e4">${e(t('footer', { tenant: data.manufacturer.name }))}</td></tr>`,
    `</table></td></tr></table></body></html>`,
  );
  text.push(`${t('openInApp')}: ${cta}`, '', t('footer', { tenant: data.manufacturer.name }));

  return {
    subject,
    html: html.join(''),
    text: text.join('\n'),
    attachments: audience === 'designer' ? attachments : [],
  };
}

// ── Envío al enviar la cotización ────────────────────────────────────────────────────────

/**
 * Encola el correo al diseñador y avisa al destinatario (panel + correo), con su audit. Va en
 * la transacción del checkout: si algo falla, la cotización no queda enviada sin aviso. Solo
 * para cotizaciones en estado `submitted` (la compra directa no manda este correo).
 */
export async function queueQuoteSubmittedMessages(
  tx: Tx,
  services: Services,
  input: { quoteId: string; actorUserId: string; designerLocale: Locale },
) {
  const [row] = await tx
    .select({ status: schema.quotes.status })
    .from(schema.quotes)
    .where(eq(schema.quotes.id, input.quoteId))
    .limit(1);
  if (row?.status !== 'submitted') {
    throw new Error('El correo de cotización solo sale con la cotización enviada');
  }
  const now = services.now();
  const data = await loadQuoteEmailData(tx, input.quoteId);

  const designerEmail = renderQuoteEmail(services, data, 'designer', input.designerLocale, now);
  const designerOutboxId = await enqueuePrerenderedEmail(tx, {
    to: data.designer.email,
    template: EMAIL_TEMPLATES.QUOTE_DESIGNER,
    email: designerEmail,
  });
  const assetLinks = data.products.reduce(
    (n, p) => n + p.assets.filter((a) => a.assetId !== null).length,
    0,
  );
  const pendingAssets = data.products.reduce(
    (n, p) => n + p.assets.filter((a) => a.assetId === null).length,
    0,
  );
  await recordAudit(tx, {
    action: AUDIT_ACTIONS.QUOTE_EMAIL_SENT,
    actorId: input.actorUserId,
    tenantId: data.manufacturer.id,
    targetType: 'quote',
    targetId: data.quote.id,
    metadata: {
      quote_id: data.quote.id,
      recipient_designer_id: data.designer.id,
      outboxId: designerOutboxId,
      locale: input.designerLocale,
      serviceTier: data.quote.serviceTier,
      attachments: designerEmail.attachments.length,
      assetLinks,
      pendingAssets,
      boardLinked: data.quote.boardId !== null,
    },
  });

  const members = await tenantMemberIds(tx, data.recipient.tenantId);
  await notifyUsers(tx, members, {
    kind: NOTIFICATION_KINDS.QUOTE_SUBMITTED,
    aboutTenantId: data.recipient.tenantId,
    payload: {
      quoteId: data.quote.id,
      ref: data.quote.ref,
      designerName: designerDisplayName(data.designer),
      manufacturerName: data.manufacturer.name,
      total: data.quote.total,
      currency: data.quote.currency,
      serviceTier: data.quote.serviceTier,
      serviceCost: centsToMoney(data.quote.installationCostCents),
    },
  });
  let recipientOutboxId: string | null = null;
  if (data.recipient.email) {
    recipientOutboxId = await enqueuePrerenderedEmail(tx, {
      to: data.recipient.email,
      template: EMAIL_TEMPLATES.QUOTE_RECIPIENT,
      email: renderQuoteEmail(services, data, 'recipient', data.recipient.locale, now),
    });
  }
  await recordAudit(tx, {
    action: AUDIT_ACTIONS.QUOTE_NOTIFICATION_SENT,
    actorId: input.actorUserId,
    tenantId: data.recipient.tenantId,
    targetType: 'quote',
    targetId: data.quote.id,
    metadata: {
      quote_id: data.quote.id,
      routedTo: data.recipient.kind,
      recipientTenantId: data.recipient.tenantId,
      notifiedUsers: members.length,
      emailQueued: recipientOutboxId !== null,
      outboxId: recipientOutboxId,
      serviceTier: data.quote.serviceTier,
      workOrderRequested: data.quote.serviceTier !== 'dropoff',
    },
  });
  return { designerOutboxId, recipientOutboxId, notifiedUsers: members.length };
}
