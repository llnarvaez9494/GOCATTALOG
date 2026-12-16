import { createHmac, timingSafeEqual } from 'node:crypto';

import { and, eq, isNull, schema } from '@gocattalog/db';

import { PUBLISHED_PRODUCT_STATUS } from './routers/catalog';

import type { Services } from './trpc';

/**
 * Links firmados a los assets del fabricante (Prompt 22) para el correo de cotización: el token
 * (HMAC con AUTH_HASH_SECRET, separado por dominio) nombra UN asset y su vencimiento. La ruta
 * /api/asset-links/<token> vuelve a mirar el asset (debe seguir disponible) y redirige al
 * archivo. Pasado el TTL el link responde 410 aunque el archivo siga existiendo.
 */
export const ASSET_LINK_TTL_SECONDS = 7 * 24 * 60 * 60;
export const ASSET_LINK_PATH = '/api/asset-links/';

interface AssetLinkPayload {
  /** product_assets.id */
  a: string;
  /** Vencimiento, epoch en milisegundos. */
  e: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const mac = (secret: string, body: string) =>
  createHmac('sha256', `asset-link:${secret}`).update(body).digest('base64url');

export function signAssetLink(secret: string, assetId: string, expiresAt: Date): string {
  const body = b64(
    JSON.stringify({ a: assetId, e: expiresAt.getTime() } satisfies AssetLinkPayload),
  );
  return `${body}.${mac(secret, body)}`;
}

export type AssetLinkCheck =
  | { ok: true; assetId: string; expiresAt: Date }
  | { ok: false; error: 'INVALID_TOKEN' | 'EXPIRED' };

export function verifyAssetLink(secret: string, token: string, now: Date): AssetLinkCheck {
  if (token.length > 512) return { ok: false, error: 'INVALID_TOKEN' };
  const [body, given, extra] = token.split('.');
  if (!body || !given || extra !== undefined) return { ok: false, error: 'INVALID_TOKEN' };
  const expected = Buffer.from(mac(secret, body));
  const actual = Buffer.from(given);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, error: 'INVALID_TOKEN' };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, error: 'INVALID_TOKEN' };
  }
  const p = payload as Partial<AssetLinkPayload>;
  if (typeof p.a !== 'string' || !UUID_RE.test(p.a) || typeof p.e !== 'number') {
    return { ok: false, error: 'INVALID_TOKEN' };
  }
  if (p.e <= now.getTime()) return { ok: false, error: 'EXPIRED' };
  return { ok: true, assetId: p.a, expiresAt: new Date(p.e) };
}

/** URL absoluta (si hay appUrl) del link firmado de un asset. */
export function assetLinkUrl(services: Services, assetId: string, now: Date): string {
  const token = signAssetLink(
    services.hashSecret,
    assetId,
    new Date(now.getTime() + ASSET_LINK_TTL_SECONDS * 1000),
  );
  const path = `${ASSET_LINK_PATH}${token}`;
  return services.appUrl ? new URL(path, services.appUrl).toString() : path;
}

/**
 * Destino de la redirección: https absoluto, o una ruta de la propia app resuelta contra su
 * origen (nunca javascript:, data:, http plano ni "/\\otro-host" que el parser convierte en
 * otro dominio). Devuelve la URL final o null.
 */
export function safeAssetTarget(fileUrl: string, base: string): string | null {
  if (fileUrl.includes('\\')) return null;
  let target: URL;
  let origin: URL;
  try {
    origin = new URL(base);
    target = new URL(fileUrl, origin);
  } catch {
    return null;
  }
  if (/^https:\/\//i.test(fileUrl)) return target.protocol === 'https:' ? target.toString() : null;
  if (/^\/(?!\/)/.test(fileUrl) && target.origin === origin.origin) return target.toString();
  return null;
}

/** GET /api/asset-links/<token>: 302 al archivo, 410 vencido, 404 inválido o ya no disponible. */
export async function handleAssetLink(
  services: Services,
  token: string,
  requestUrl: string,
): Promise<Response> {
  const check = verifyAssetLink(services.hashSecret, token, services.now());
  if (!check.ok) {
    return new Response(check.error === 'EXPIRED' ? 'Link vencido' : 'No encontrado', {
      status: check.error === 'EXPIRED' ? 410 : 404,
      headers: { 'cache-control': 'no-store' },
    });
  }
  const { productAssets, products } = schema;
  // El link deja de servir en cuanto el asset deja de estar disponible o el producto se
  // despublica o se borra, aunque el token siga vigente.
  const [asset] = await services.db
    .select({ fileUrl: productAssets.fileUrl })
    .from(productAssets)
    .innerJoin(
      products,
      and(eq(products.id, productAssets.productId), eq(products.tenantId, productAssets.tenantId)),
    )
    .where(
      and(
        eq(productAssets.id, check.assetId),
        eq(productAssets.status, 'available'),
        eq(products.status, PUBLISHED_PRODUCT_STATUS),
        isNull(products.deletedAt),
      ),
    )
    .limit(1);
  const location = asset?.fileUrl
    ? safeAssetTarget(asset.fileUrl, services.appUrl ?? requestUrl)
    : null;
  if (!location) {
    return new Response('No encontrado', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  return new Response(null, {
    status: 302,
    headers: {
      location,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  });
}
