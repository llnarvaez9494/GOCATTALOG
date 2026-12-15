'use client';

import { MAX_QUOTE_QUANTITY } from '@gocattalog/domain';
import { Badge, Button, Input } from '@gocattalog/ui';
import { Minus, Plus, Trash2, Upload } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';

import { fabricFileToJpeg } from '@/components/product-sheet/configurator';
import { formatMoney } from '@/lib/cart';
import { api } from '@/lib/trpc';

import type { CartLineData } from './cart-view';

/** Una línea del carrito: producto, variante, cantidad editable, precios y sus problemas. */
export function CartLine({
  line,
  currency,
  busy,
  onQuantity,
  onRemove,
  onFabric,
}: {
  line: CartLineData;
  currency: string;
  busy: boolean;
  onQuantity: (quantity: number) => void;
  onRemove: () => void;
  /** Sube la foto de la tela COM y la asocia a la línea. */
  onFabric: (upload: () => Promise<string>) => void;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const money = (amount: string) => formatMoney(locale, amount, currency);
  // Lo que el usuario está escribiendo; null = el campo muestra la cantidad REAL del servidor
  // (así, tras guardar o tras un rechazo, nunca queda un número que el servidor no tiene).
  const [draft, setDraft] = useState<string | null>(null);
  const qty = draft ?? String(line.quantity);
  useEffect(() => {
    if (!busy) setDraft(null);
  }, [busy]);
  // Imagen rota (host del fabricante caído): queda el recuadro neutro, sin icono roto.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const imgBroken = brokenUrl !== null && brokenUrl === line.imageUrl;
  const qtyId = useId();
  const parsed = Number(qty);
  const validQty = Number.isInteger(parsed) && parsed >= 1 && parsed <= MAX_QUOTE_QUANTITY;

  const commit = (value: number) => {
    if (!Number.isInteger(value) || value < 1 || value > MAX_QUOTE_QUANTITY) return;
    if (value === line.quantity) {
      setDraft(null);
      return;
    }
    // El valor escrito se queda visible mientras se guarda; al terminar (busy → false, ya con
    // el carrito releído) el campo vuelve a mostrar la cantidad real del servidor.
    onQuantity(value);
  };

  const needsVariant = line.issues.some(
    (i) => i === 'VARIANT_REQUIRED' || i === 'VARIANT_UNAVAILABLE',
  );
  const needsFabric = line.issues.includes('COM_FABRIC_MISSING');

  return (
    <li
      className="grid gap-3 border-b py-4 last:border-b-0 sm:grid-cols-[64px_1fr_auto]"
      data-testid="cart-line"
      data-line-id={line.id}
    >
      <div className="hidden size-16 overflow-hidden rounded-md border bg-muted sm:block">
        {line.imageUrl ? (
          // Imágenes del catálogo en hosts de cada fabricante: sin optimizador de Next.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={line.imageUrl}
            alt=""
            className={`size-full object-cover ${imgBroken ? 'invisible' : ''}`}
            loading="lazy"
            onError={() => {
              setBrokenUrl(line.imageUrl);
            }}
          />
        ) : null}
      </div>
      <div className="grid min-w-0 gap-1">
        <Link
          href={`/products/${line.productId}`}
          className="font-medium underline-offset-4 hover:underline"
        >
          {line.productName}
        </Link>
        <p className="text-sm text-muted-foreground" data-testid="cart-line-variant">
          {line.variantName ?? t('line.noVariant')}
          {line.sku ? <span className="ml-2 font-mono text-xs">{line.sku}</span> : null}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {line.enterprise ? (
            <Badge
              variant="info"
              data-testid="enterprise-badge"
              title={t('line.enterpriseHint', { n: line.enterpriseThreshold })}
            >
              {t('line.enterprise')}
            </Badge>
          ) : null}
          {line.com ? <Badge variant="outline">{t('line.com')}</Badge> : null}
          {line.com?.upchargePending ? (
            <span className="text-xs text-muted-foreground">{t('line.comUpchargePending')}</span>
          ) : null}
        </div>
        {line.issues.length > 0 ? (
          <ul className="grid gap-1 text-sm text-danger-foreground">
            {line.issues.map((issue) => (
              <li key={issue} data-testid="cart-line-issue" data-code={issue}>
                {t(`checker.issue.${issue}`)}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {needsVariant ? (
            <Link
              // La ficha reemplaza ESTA línea (misma cantidad) al añadir la variante elegida.
              href={`/products/${line.productId}?replaceLine=${line.id}&qty=${String(line.quantity)}`}
              className="text-sm font-medium text-primary-text underline-offset-4 hover:underline"
              data-testid="cart-line-configure"
            >
              {t('line.configure')}
            </Link>
          ) : null}
          {needsFabric ? (
            <label className="inline-flex cursor-pointer items-center gap-1 text-sm font-medium text-primary-text">
              <Upload aria-hidden="true" className="size-4" />
              {t('line.comUpload')}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                data-testid="com-fabric-upload"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  onFabric(async () => {
                    let jpeg: { base64: string; previewUrl: string };
                    try {
                      jpeg = await fabricFileToJpeg(file);
                    } catch {
                      // Archivo que el navegador no sabe decodificar (HEIC renombrado, corrupto…).
                      throw new Error('INVALID_FABRIC_IMAGE');
                    }
                    URL.revokeObjectURL(jpeg.previewUrl);
                    const { fabricId } = await api.productSheet.uploadComFabric.mutate({
                      productId: line.productId,
                      image: { mimeType: 'image/jpeg', base64: jpeg.base64 },
                    });
                    return fabricId;
                  });
                }}
              />
            </label>
          ) : null}
        </div>
      </div>
      <div className="grid content-start gap-2 sm:justify-items-end">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            aria-label={t('line.decrease')}
            disabled={busy || line.quantity <= 1}
            onClick={() => {
              commit(line.quantity - 1);
            }}
            data-testid="cart-line-qty-dec"
          >
            <Minus aria-hidden="true" />
          </Button>
          <label htmlFor={qtyId} className="sr-only">
            {t('line.quantity')}
          </label>
          <Input
            id={qtyId}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_QUOTE_QUANTITY}
            step={1}
            value={qty}
            className="h-8 w-20 text-center"
            aria-invalid={!validQty}
            disabled={busy}
            data-testid="cart-line-qty"
            onChange={(e) => {
              setDraft(e.target.value);
            }}
            onBlur={() => {
              commit(parsed);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit(parsed);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            aria-label={t('line.increase')}
            disabled={busy || line.quantity >= MAX_QUOTE_QUANTITY}
            onClick={() => {
              commit(line.quantity + 1);
            }}
            data-testid="cart-line-qty-inc"
          >
            <Plus aria-hidden="true" />
          </Button>
        </div>
        {!validQty ? (
          <p className="text-xs text-danger-foreground" role="alert">
            {t('line.invalidQty', { max: MAX_QUOTE_QUANTITY })}
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          {t('line.unitPrice')}:{' '}
          <span className="text-foreground" data-testid="cart-line-unit-price">
            {money(line.unitPrice)}
          </span>
        </p>
        <p className="font-semibold" data-testid="cart-line-total">
          {money(line.lineTotal)}
        </p>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={onRemove}
          data-testid="cart-line-remove"
        >
          <Trash2 aria-hidden="true" />
          {t('line.remove')}
        </Button>
      </div>
    </li>
  );
}
