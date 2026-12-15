'use client';

import {
  COM_FABRIC_MAX_EDGE,
  configuredLeadTime,
  findVariant,
  nearestVariant,
  selectionOf,
  UNSET,
  type ConfigAttrs,
} from '@gocattalog/domain';
import { Button } from '@gocattalog/ui';
import { AlertTriangle, ImagePlus, Loader2, Palette, Wand2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';

import { applyFabric } from '@/lib/apply-fabric';
import type { api } from '@/lib/trpc';

export type ConfigData = Awaited<ReturnType<typeof api.productSheet.configuration.query>>;
type ConfigVariantOut = ConfigData['variants'][number];

export interface ComState {
  enabled: boolean;
  /** Tela subida: id para la cotización + URL local (blob:) para la vista previa. */
  fabric: { fabricId: string; previewUrl: string } | null;
}

/**
 * Estado derivado de la selección actual. Todo sale de valores que ya calculó el servidor:
 * cambiar una opción no consulta la red (precio e imagen cambian al instante).
 */
export function deriveConfig(data: ConfigData, selection: ConfigAttrs, com: ComState) {
  const noVariants = data.variants.length === 0;
  const variant = noVariants ? null : findVariant(data.selectors, data.variants, selection);
  const comOn = com.enabled && data.com !== null;
  const price = noVariants
    ? comOn
      ? data.basePriceWithCom
      : data.basePrice
    : variant
      ? comOn
        ? variant.priceWithCom
        : variant.price
      : null;
  return {
    variant,
    /** La selección existe en el catálogo (o el producto no tiene variantes). */
    valid: noVariants || variant !== null,
    price,
    imageUrl: variant?.imageUrl ?? null,
    quickship: (noVariants ? data.baseQuickship : (variant?.quickship ?? false)) && !comOn,
    leadTime: configuredLeadTime({
      minWeeks: data.leadTime.minWeeks,
      maxWeeks: data.leadTime.maxWeeks,
      com: comOn,
      comExtraLeadTimeDays: data.com?.extraLeadTimeDays ?? null,
    }),
    comOn,
    /** COM activo pero falta la foto de la tela: no se puede cotizar todavía. */
    comMissingFabric: comOn && com.fabric === null,
  };
}
export type DerivedConfig = ReturnType<typeof deriveConfig>;

const humanize = (raw: string) => {
  const s = raw.replace(/[_-]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

function useLabels() {
  const t = useTranslations('productSheet.config');
  return {
    attr: (code: string) =>
      code.startsWith('x:')
        ? humanize(code.slice(2))
        : t.has(`attr.${code}`)
          ? t(`attr.${code}`)
          : humanize(code),
    value: (value: string) =>
      value === UNSET
        ? t('value.unset')
        : t.has(`value.${value}`)
          ? t(`value.${value}`)
          : humanize(value),
  };
}

/** Descripción corta de una configuración ("Malla · Negro · 4D"). */
export function useDescribe() {
  const l = useLabels();
  return (data: ConfigData, v: ConfigVariantOut) =>
    data.selectors
      .map((s) => v.attrs[s.code] ?? UNSET)
      .filter((value) => value !== UNSET)
      .map((value) => l.value(value))
      .join(' · ');
}

export interface ConfiguratorPanelProps {
  data: ConfigData;
  selection: ConfigAttrs;
  /** Último atributo que cambió el diseñador (para sugerir la combinación más cercana). */
  changed: string | null;
  com: ComState;
  fabricBusy: boolean;
  fabricError: string | null;
  onSelect: (code: string, value: string) => void;
  onUseVariant: (selection: ConfigAttrs) => void;
  onComToggle: (enabled: boolean) => void;
  onFabricFile: (file: File) => void;
}

/**
 * Configurador (Prompt 17): un grupo de opciones por atributo de la categoría (sillas:
 * tapizado, estructura, altura, apoyabrazos, ruedas…). Las opciones que no existen con el
 * resto de la selección se ven tachadas; si el diseñador igual elige una combinación
 * inexistente se muestra "Combinación no disponible" con la más cercana.
 */
export function ConfiguratorPanel(props: ConfiguratorPanelProps) {
  const { data, selection, changed, com } = props;
  const t = useTranslations('productSheet.config');
  const locale = useLocale();
  const l = useLabels();
  const describe = useDescribe();
  const money = (amount: string) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency: data.currency }).format(
      Number(amount),
    );
  const fileId = useId();
  const derived = deriveConfig(data, selection, com);
  const nearest =
    derived.valid || data.variants.length === 0
      ? null
      : nearestVariant(data.selectors, data.variants, selection, changed ?? undefined);

  if (data.selectors.length === 0 && !data.com) return null;
  return (
    <section className="grid gap-4" aria-labelledby="configurator-title" data-testid="configurator">
      <h2 id="configurator-title" className="flex items-center gap-2 text-base font-semibold">
        <Wand2 aria-hidden="true" className="size-4" />
        {t('title')}
      </h2>

      {data.selectors.map((s) => (
        <fieldset key={s.code} className="grid gap-2" data-testid={`config-attr-${s.code}`}>
          <legend className="mb-1 text-sm font-medium">{l.attr(s.code)}</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={l.attr(s.code)}>
            {s.values.map((value) => {
              const checked = (selection[s.code] ?? UNSET) === value;
              const exists =
                findVariant(data.selectors, data.variants, { ...selection, [s.code]: value }) !==
                null;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  aria-describedby={exists ? undefined : `${fileId}-na`}
                  onClick={() => {
                    props.onSelect(s.code, value);
                  }}
                  className={[
                    'rounded-md border px-3 py-1.5 text-sm transition-colors',
                    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                    checked
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'bg-background hover:bg-muted',
                    exists || checked ? '' : 'text-muted-foreground line-through',
                  ].join(' ')}
                  data-testid={`config-${s.code}-${value || 'unset'}`}
                >
                  {l.value(value)}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
      <span id={`${fileId}-na`} className="sr-only">
        {t('notWithSelection')}
      </span>

      {!derived.valid ? (
        <div
          className="grid gap-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm"
          role="alert"
          data-testid="config-unavailable"
        >
          <p className="flex items-start gap-2 font-medium">
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t('unavailable')}
          </p>
          {nearest ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">
                {t('nearest', { option: describe(data, nearest) })}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  props.onUseVariant(selectionOf(data.selectors, nearest));
                }}
                data-testid="config-use-nearest"
              >
                {t('useNearest')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {data.com ? (
        <fieldset className="grid gap-2 rounded-md border p-3" data-testid="config-com">
          <legend className="px-1 text-sm font-medium">{t('com.title')}</legend>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={com.enabled}
              onChange={(e) => {
                props.onComToggle(e.target.checked);
              }}
              data-testid="config-com-toggle"
            />
            <span>
              {t('com.use')}
              <span className="block text-xs text-muted-foreground">
                {[
                  data.com.upcharge !== null
                    ? t('com.upcharge', { amount: money(data.com.upcharge) })
                    : data.com.upchargePending
                      ? t('com.upchargePending')
                      : t('com.upchargeIncluded'),
                  data.com.extraLeadTimeDays !== null
                    ? t('com.extraDays', { days: data.com.extraLeadTimeDays })
                    : t('com.extraDaysPending'),
                  data.com.minYards ? t('com.minYards', { yards: data.com.minYards }) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
          </label>
          {com.enabled ? (
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <label
                  htmlFor={fileId}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm hover:bg-muted focus-within:outline-2 focus-within:outline-ring"
                >
                  {props.fabricBusy ? (
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  ) : (
                    <ImagePlus aria-hidden="true" className="size-4" />
                  )}
                  {com.fabric ? t('com.replaceFabric') : t('com.uploadFabric')}
                  <input
                    id={fileId}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    disabled={props.fabricBusy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) props.onFabricFile(file);
                      e.target.value = '';
                    }}
                    data-testid="config-com-file"
                  />
                </label>
                {com.fabric ? (
                  // Tela del diseñador (blob: local) — <img> simple.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={com.fabric.previewUrl}
                    alt={t('com.fabricAlt')}
                    className="size-10 rounded border object-cover"
                    data-testid="config-com-swatch"
                  />
                ) : null}
              </div>
              {derived.comMissingFabric && !props.fabricBusy ? (
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Palette aria-hidden="true" className="size-3.5" />
                  {t('com.needFabric')}
                </p>
              ) : null}
              {props.fabricError ? (
                <p className="text-xs text-danger-foreground" role="alert">
                  {props.fabricError}
                </p>
              ) : null}
            </div>
          ) : null}
        </fieldset>
      ) : null}
    </section>
  );
}

/* ───────── Imagen configurada con la tela COM ───────── */

function loadImage(src: string, crossOrigin: boolean) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = 'anonymous';
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      reject(new Error('image load failed'));
    };
    img.src = src;
  });
}

async function composeFabric(productSrc: string, fabricSrc: string): Promise<string> {
  const [product, fabric] = await Promise.all([
    loadImage(productSrc, true),
    loadImage(fabricSrc, false),
  ]);
  const scale = Math.min(1, 1200 / Math.max(product.naturalWidth, product.naturalHeight));
  const w = Math.max(1, Math.round(product.naturalWidth * scale));
  const h = Math.max(1, Math.round(product.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  ctx.drawImage(product, 0, 0, w, h);
  // Lanza si la imagen del fabricante no permite CORS (canvas "tainted") → overlay CSS.
  const base = ctx.getImageData(0, 0, w, h);
  // Tela en mosaico de ~1/6 del ancho: escala creíble del tejido sobre el mueble.
  const tile = Math.max(24, Math.round(w / 6));
  const fc = document.createElement('canvas');
  fc.width = tile;
  fc.height = tile;
  const fctx = fc.getContext('2d');
  if (!fctx) throw new Error('no 2d context');
  fctx.drawImage(fabric, 0, 0, tile, tile);
  const swatch = fctx.getImageData(0, 0, tile, tile);
  const out = applyFabric(base.data, w, h, swatch.data, tile, tile);
  const result = ctx.createImageData(w, h);
  result.data.set(out);
  ctx.putImageData(result, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Foto del producto con la tela COM aplicada (vista previa). Primero intenta componerla en un
 * canvas (fondo intacto, tela con el sombreado del mueble); si la imagen del fabricante no
 * permite leer píxeles (CORS) o no carga, superpone la tela con mezcla "multiply".
 */
export function ConfiguredImage({
  src,
  fabricSrc,
  alt,
}: {
  src: string | null;
  fabricSrc: string;
  alt: string;
}) {
  const t = useTranslations('productSheet.config');
  const [composed, setComposed] = useState<{ key: string; url: string | null } | null>(null);
  const key = `${src ?? ''}|${fabricSrc}`;

  useEffect(() => {
    let alive = true;
    if (!src) {
      setComposed({ key, url: null });
      return;
    }
    composeFabric(src, fabricSrc)
      .then((url) => {
        if (alive) setComposed({ key, url });
      })
      .catch(() => {
        if (alive) setComposed({ key, url: null });
      });
    return () => {
      alive = false;
    };
  }, [fabricSrc, key, src]);

  const ready = composed?.key === key ? composed : null;
  return (
    <div className="relative size-full" data-testid="config-com-preview">
      {ready?.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={ready.url}
          alt={alt}
          className="size-full object-contain"
          data-mode="composed"
          draggable={false}
        />
      ) : (
        <>
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt={alt} className="size-full object-contain" draggable={false} />
          ) : null}
          <div
            aria-hidden="true"
            className="absolute inset-[12%] rounded-xl opacity-80 mix-blend-multiply"
            style={{ backgroundImage: `url("${fabricSrc}")`, backgroundSize: '96px' }}
            data-mode="overlay"
          />
        </>
      )}
      <span className="absolute top-2 left-2 rounded-full bg-background/90 px-2 py-0.5 text-xs font-medium">
        {t('com.previewLabel')}
      </span>
    </div>
  );
}

/** Archivo de tela → JPEG reducido (≤768 px) en base64, listo para subir. */
export async function fabricFileToJpeg(
  file: File,
): Promise<{ base64: string; previewUrl: string }> {
  const previewUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(previewUrl, false);
    const scale = Math.min(1, COM_FABRIC_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), previewUrl };
  } catch (e) {
    // Sin éxito nadie recibe previewUrl para liberarlo: se libera aquí.
    URL.revokeObjectURL(previewUrl);
    throw e;
  }
}
