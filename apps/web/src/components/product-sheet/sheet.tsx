'use client';

import {
  inchesToCm,
  isEnterpriseQuantity,
  MAX_QUOTE_QUANTITY,
  type ConfigAttrs,
  type ConfigurationInput,
  type SheetField,
} from '@gocattalog/domain';
import { Badge, Button, Input, Tabs, TabsContent, TabsList, TabsTrigger } from '@gocattalog/ui';
import {
  BadgeCheck,
  Check,
  ChevronDown,
  Clock,
  Download,
  FileText,
  Flag,
  ShieldCheck,
  ShoppingCart,
  Truck,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { createContext, useContext, useState, type ReactNode } from 'react';

import { notifyCartChanged } from '@/lib/cart';
import { api, trpcErrorOf } from '@/lib/trpc';

import {
  ConfiguratorPanel,
  ConfiguredImage,
  deriveConfig,
  fabricFileToJpeg,
  useDescribe,
  type ComState,
  type ConfigData,
  type DerivedConfig,
} from './configurator';
import { ProductGallery, type GalleryItem } from './gallery';
import { TechnicalDrawing } from './technical-drawing';

export type ProductSheetData = Awaited<ReturnType<typeof api.productSheet.get.query>>;

/* ───────── "Pendiente / solicitar al fabricante" ───────── */

interface PendingCtx {
  requested: Set<SheetField>;
  request: (field: SheetField) => void;
  busy: SheetField | null;
}
const Pending = createContext<PendingCtx | null>(null);

/** Valor faltante: texto "pendiente" + botón "Solicitar" (registra demanda en audit_log). */
export function PendingValue({ field }: { field: SheetField }) {
  const t = useTranslations('productSheet.pending');
  const ctx = useContext(Pending);
  const done = ctx?.requested.has(field) ?? false;
  return (
    <span
      className="inline-flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
      data-testid={`pending-${field}`}
    >
      <span className="italic">{t('label')}</span>
      {done ? (
        <span
          className="inline-flex items-center gap-1 text-xs text-success-foreground"
          role="status"
        >
          <Check aria-hidden="true" className="size-3.5" />
          {t('requested')}
        </span>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={ctx?.busy === field}
          onClick={() => ctx?.request(field)}
          data-testid={`request-${field}`}
        >
          <Flag aria-hidden="true" />
          {t('request')}
        </Button>
      )}
    </span>
  );
}

/* ───────── Formatos ───────── */

function useFormat() {
  const locale = useLocale();
  return {
    money: (amount: string, currency: string) =>
      new Intl.NumberFormat(locale, { style: 'currency', currency }).format(Number(amount)),
    /** 'YYYY-MM-DD' o ISO → fecha local sin corrimiento por zona horaria. */
    date: (value: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
        new Date(value.length === 10 ? `${value}T00:00:00Z` : value),
      ),
  };
}

/* ───────── Panel de compra ───────── */

function BuyPanelHeader({ sheet }: { sheet: ProductSheetData }) {
  const t = useTranslations('productSheet');
  const certified = sheet.certifications.filter((c) => c.status === 'certified');
  const badges = [...new Set(certified.map((c) => c.badge))].filter(
    (b) => b !== 'baa' && b !== 'taa',
  );
  const baaTaa =
    sheet.baaTaa === true || certified.some((c) => c.badge === 'baa' || c.badge === 'taa');
  const inProcess = sheet.certifications.filter((c) => c.status === 'pending');
  return (
    <div className="grid gap-3" data-testid="sheet-header">
      <div className="grid gap-1">
        <p className="text-sm text-muted-foreground">{sheet.manufacturer}</p>
        <h1 className="text-2xl font-semibold leading-tight sm:text-3xl">{sheet.name}</h1>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span>
            {t('sku')}: <span className="font-mono text-foreground">{sheet.sku}</span>
          </span>
          <span className="flex flex-wrap items-center gap-1">
            {t('designer')}:{' '}
            {sheet.designerName ? (
              <span className="text-foreground">{sheet.designerName}</span>
            ) : (
              <PendingValue field="designer_name" />
            )}
          </span>
        </p>
      </div>
      <ul
        className="flex flex-wrap gap-2"
        aria-label={t('certifications')}
        data-testid="certification-badges"
      >
        {badges.map((b) => (
          <li key={b}>
            <Badge variant="success" className="px-2.5 py-1 text-xs" data-testid={`badge-${b}`}>
              <ShieldCheck aria-hidden="true" />
              {t(`badge.${b}`)}
            </Badge>
          </li>
        ))}
        {baaTaa ? (
          <li>
            <Badge variant="info" className="px-2.5 py-1 text-xs" data-testid="badge-baa_taa">
              <Flag aria-hidden="true" />
              {t('badge.baa_taa')}
            </Badge>
          </li>
        ) : null}
        {inProcess.map((c) => (
          <li key={c.standard}>
            <Badge variant="outline" className="px-2.5 py-1 text-xs text-muted-foreground">
              {t('badge.inProcess', { name: t(`badge.${c.badge}`) })}
            </Badge>
          </li>
        ))}
        {badges.length === 0 && !baaTaa && inProcess.length === 0 ? (
          <li className="text-sm text-muted-foreground">{t('noCertifications')}</li>
        ) : null}
      </ul>
      {sheet.baaTaa === null ? (
        <p className="text-sm">
          {t('badge.baa_taa')}: <PendingValue field="baa_taa" />
        </p>
      ) : null}
    </div>
  );
}

/** Configuración actual (Prompt 17): precio, plazo y quick-ship salen de aquí, no del "desde". */
interface BuyConfig {
  data: ConfigData;
  derived: DerivedConfig;
  /** Lo que se envía a addToQuote; el servidor lo vuelve a resolver y validar. */
  input: ConfigurationInput;
  summary: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parámetros de reemplazo de línea que pone el carrito; inválidos → se ignoran. */
function readReplaceParams(): { lineId: string; quantity: number } | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const lineId = params.get('replaceLine');
  if (!lineId || !UUID_RE.test(lineId)) return null;
  const n = Number(params.get('qty'));
  const quantity = Number.isInteger(n) && n >= 1 && n <= MAX_QUOTE_QUANTITY ? n : 1;
  return { lineId, quantity };
}

const weeksRange = (min: number, max: number | null) =>
  max !== null && max !== min ? `${String(min)}-${String(max)}` : String(min);

function BuyPanel({ sheet, config }: { sheet: ProductSheetData; config: BuyConfig | null }) {
  const t = useTranslations('productSheet');
  const f = useFormat();
  // ?replaceLine=<id>&qty=<n>: llega desde el carrito ("Elegir variante") para reemplazar esa
  // línea (sin variante) con la configuración elegida aquí, conservando su cantidad.
  const [replace, setReplace] = useState(readReplaceParams);
  const [qty, setQty] = useState(() => String(replace?.quantity ?? 1));
  const [status, setStatus] = useState<
    | { kind: 'added'; count: number; forPurchase: boolean }
    | { kind: 'error'; message: string }
    | null
  >(null);
  const [busy, setBusy] = useState(false);
  const tc = useTranslations('productSheet.config');
  const quantity = Number(qty);
  const validQty = Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_QUOTE_QUANTITY;
  const lead = sheet.leadTime;
  const a = sheet.availability;
  const derived = config?.derived ?? null;
  // Combinación inexistente o COM sin foto de tela → no se puede cotizar.
  const blockedBy = !derived
    ? null
    : !derived.valid
      ? tc('unavailableBlock')
      : derived.comMissingFabric
        ? tc('needFabricBlock')
        : null;

  const clearReplace = () => {
    setReplace(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('replaceLine');
    url.searchParams.delete('qty');
    window.history.replaceState(null, '', url);
  };

  /** Añade al carrito; "Comprar ahora" hace lo mismo y lleva al checkout del carrito. */
  const add = (forPurchase = false) => {
    if (!validQty) return;
    setBusy(true);
    setStatus(null);
    api.productSheet.addToQuote
      .mutate({
        productId: sheet.id,
        quantity,
        ...(config ? { configuration: config.input } : {}),
        ...(replace ? { replaceLineId: replace.lineId } : {}),
      })
      .then((r) => {
        notifyCartChanged();
        // Reemplazo hecho: las próximas adiciones ya no reemplazan nada.
        if (replace) clearReplace();
        setStatus({ kind: 'added', count: r.productQuantity, forPurchase });
      })
      .catch((e: unknown) => {
        const { code, message } = trpcErrorOf(e);
        // La línea a reemplazar ya no está (otra pestaña la cambió): se sale del modo reemplazo.
        if (message === 'CART_LINE_NOT_FOUND' && replace) clearReplace();
        setStatus({
          kind: 'error',
          message:
            code === 'TOO_MANY_REQUESTS'
              ? t('buy.rateLimited')
              : message === 'COMBINATION_UNAVAILABLE'
                ? tc('serverUnavailable')
                : message === 'COM_FABRIC_NOT_FOUND'
                  ? tc('serverFabric')
                  : message === 'CART_FULL'
                    ? t('buy.cartFull')
                    : message === 'QUOTE_QUANTITY_TOO_LARGE'
                      ? t('buy.quantityTooLarge', { max: MAX_QUOTE_QUANTITY })
                      : message === 'QUOTE_TOTAL_TOO_LARGE'
                        ? t('buy.totalTooLarge')
                        : message === 'CART_LINE_NOT_FOUND'
                          ? t('buy.replaceGone')
                          : t('buy.error'),
        });
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <div className="grid gap-4 rounded-lg border p-4 sm:p-5" data-testid="buy-panel">
      {replace ? (
        <p className="rounded-md bg-info/10 p-2 text-sm" role="status" data-testid="replace-notice">
          {t('buy.replacing')}
        </p>
      ) : null}
      <div className="grid gap-1">
        {derived && config ? (
          <>
            <p className="text-sm text-muted-foreground">
              {!derived.valid
                ? tc('priceNa')
                : config.data.visibility === 'exact'
                  ? tc('priceExact')
                  : tc('priceBand')}
            </p>
            <p className="text-3xl font-semibold" data-testid="config-price" aria-live="polite">
              {derived.price !== null ? f.money(derived.price, config.data.currency) : '—'}
            </p>
            <p className="text-xs text-muted-foreground" data-testid="from-price">
              {tc('fromHint', { amount: f.money(sheet.price.from, sheet.price.currency) })}
            </p>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {sheet.price.visibility === 'exact' ? t('price.from') : t('price.fromBand')}
            </p>
            <p className="text-3xl font-semibold" data-testid="from-price">
              {f.money(sheet.price.from, sheet.price.currency)}
            </p>
          </>
        )}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {sheet.price.validUntil ? (
            <Badge variant="muted" data-testid="price-valid-until">
              {t('price.validUntil', { date: f.date(sheet.price.validUntil) })}
            </Badge>
          ) : (
            <span className="flex flex-wrap items-center gap-1">
              {t('price.validUntilLabel')}: <PendingValue field="price_valid_until" />
            </span>
          )}
        </div>
        {sheet.price.visibility === 'from' ? (
          <p className="text-xs text-muted-foreground">{t('price.linkHint')}</p>
        ) : null}
      </div>

      <dl className="grid gap-2 text-sm">
        <div className="flex items-start gap-2">
          <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <dt className="sr-only">{t('leadTime.label')}</dt>
          <dd data-testid="lead-time" aria-live="polite">
            {lead.minWeeks === null ? (
              <span className="flex flex-wrap items-center gap-1">
                {t('leadTime.label')}: <PendingValue field="lead_time" />
              </span>
            ) : derived && derived.leadTime.minWeeks !== null ? (
              <span className="grid gap-0.5">
                <span>
                  {tc('leadTime', {
                    range: weeksRange(derived.leadTime.minWeeks, derived.leadTime.maxWeeks),
                    weeks: derived.leadTime.maxWeeks ?? derived.leadTime.minWeeks,
                  })}
                  {derived.leadTime.comWeeks > 0
                    ? ` ${tc('leadCom', { weeks: derived.leadTime.comWeeks })}`
                    : ''}
                  {derived.leadTime.comPending ? ` ${tc('leadComPending')}` : ''}
                </span>
                {derived.leadTime.comWeeks > 0 && derived.leadTime.totalMinWeeks !== null ? (
                  <span className="font-medium" data-testid="lead-time-total">
                    {tc('leadTimeTotal', {
                      range: weeksRange(
                        derived.leadTime.totalMinWeeks,
                        derived.leadTime.totalMaxWeeks,
                      ),
                      weeks: derived.leadTime.totalMaxWeeks ?? derived.leadTime.totalMinWeeks,
                    })}
                  </span>
                ) : null}
              </span>
            ) : (
              t('leadTime.value', {
                range:
                  lead.maxWeeks && lead.maxWeeks !== lead.minWeeks
                    ? `${String(lead.minWeeks)}-${String(lead.maxWeeks)}`
                    : String(lead.minWeeks),
                weeks: lead.maxWeeks ?? lead.minWeeks,
                date: f.date(lead.updatedAt),
              })
            )}
          </dd>
        </div>
        <div className="flex items-start gap-2">
          {a.quickship ? (
            <Zap aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          ) : (
            <Truck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          )}
          <dt className="sr-only">{t('availability.label')}</dt>
          <dd className="flex flex-wrap gap-2" data-testid="availability">
            <Badge variant={a.status === 'in_stock' ? 'success' : 'secondary'}>
              {t(`availability.${a.status}`)}
            </Badge>
            {derived && config ? (
              derived.quickship ? (
                <Badge variant="accent" data-testid="config-quickship" data-quickship="true">
                  {config.data.quickshipDays
                    ? tc('quickshipOnDays', { days: config.data.quickshipDays })
                    : tc('quickshipOn')}
                </Badge>
              ) : (
                <Badge variant="muted" data-testid="config-quickship" data-quickship="false">
                  {derived.comOn && a.quickship ? tc('quickshipComOff') : tc('quickshipOff')}
                </Badge>
              )
            ) : a.quickship ? (
              <Badge variant="accent">
                {a.quickshipDays
                  ? t('availability.quickshipDays', { days: a.quickshipDays })
                  : t('availability.quickship')}
              </Badge>
            ) : null}
          </dd>
        </div>
      </dl>

      <div className="grid gap-3">
        <label className="grid gap-1 text-sm" htmlFor="sheet-qty">
          {t('buy.quantity')}
          <Input
            id="sheet-qty"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_QUOTE_QUANTITY}
            step={1}
            value={qty}
            onChange={(e) => {
              setQty(e.target.value);
              setStatus(null);
            }}
            className="w-32"
            aria-invalid={!validQty}
            data-testid="quantity"
          />
        </label>
        {!validQty ? (
          <p className="text-xs text-danger-foreground" role="alert">
            {t('buy.invalidQty', { max: MAX_QUOTE_QUANTITY })}
          </p>
        ) : isEnterpriseQuantity(quantity, sheet.price.enterpriseThreshold) ? (
          <p className="text-xs text-muted-foreground">
            {t('buy.enterprise', { n: sheet.price.enterpriseThreshold })}
          </p>
        ) : null}
        <Button
          size="lg"
          onClick={() => {
            add();
          }}
          disabled={!validQty || busy || blockedBy !== null}
          aria-describedby={blockedBy ? 'add-blocked' : undefined}
          data-testid="add-to-quote"
        >
          <FileText aria-hidden="true" />
          {t('buy.addToQuote')}
        </Button>
        {blockedBy ? (
          <p id="add-blocked" className="text-xs text-muted-foreground" data-testid="add-blocked">
            {blockedBy}
          </p>
        ) : null}
        {sheet.directPurchaseEnabled ? (
          <Button
            size="lg"
            variant="outline"
            disabled={!validQty || busy || blockedBy !== null}
            onClick={() => {
              add(true);
            }}
            data-testid="buy-now"
          >
            <ShoppingCart aria-hidden="true" />
            {t('buy.buyNow')}
          </Button>
        ) : null}
        {status?.kind === 'added' ? (
          <div className="grid gap-1" role="status">
            <p className="flex items-center gap-1 text-sm text-success-foreground">
              <BadgeCheck aria-hidden="true" className="size-4" />
              {status.forPurchase
                ? t('buy.addedForPurchase')
                : t('buy.added', { count: status.count })}
              {config?.summary ? ` · ${tc('summary', { summary: config.summary })}` : ''}
            </p>
            <Link
              href="/cart"
              className="text-sm font-medium text-primary-text underline-offset-4 hover:underline"
              data-testid="view-cart"
            >
              {t('buy.viewCart')}
            </Link>
          </div>
        ) : null}
        {status?.kind === 'error' ? (
          <p className="text-sm text-danger-foreground" role="alert">
            {status.message}
          </p>
        ) : null}
      </div>

      <div className="text-sm">
        {sheet.tearSheetUrl ? (
          <a
            href={sheet.tearSheetUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-primary-text underline-offset-4 hover:underline"
            data-testid="tear-sheet-link"
          >
            <Download aria-hidden="true" className="size-4" />
            {t('tearSheet')}
          </a>
        ) : (
          <span className="flex flex-wrap items-center gap-1">
            {t('tearSheet')}: <PendingValue field="tear_sheet" />
          </span>
        )}
      </div>
    </div>
  );
}

/* ───────── Pestañas ───────── */

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b py-2 sm:grid-cols-[14rem_1fr] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

const inches = (min: number, max = min) =>
  min === max
    ? `${String(min)}" (${String(inchesToCm(min))} cm)`
    : `${String(min)}–${String(max)}" (${String(inchesToCm(min))}–${String(inchesToCm(max))} cm)`;

function SpecsTable({ sheet }: { sheet: ProductSheetData }) {
  const t = useTranslations('productSheet.specs');
  const s = sheet.specs;
  const d = s.dimensions;
  return (
    <dl data-testid="specs-table">
      <Row label={t('width')}>{d ? inches(d.widthIn) : <PendingValue field="dimensions" />}</Row>
      <Row label={t('depth')}>{d ? inches(d.depthIn) : <PendingValue field="dimensions" />}</Row>
      <Row label={t('height')}>
        {d ? inches(d.heightIn.min, d.heightIn.max) : <PendingValue field="dimensions" />}
      </Row>
      {d?.seatHeightIn ? (
        <Row label={t('seatHeight')}>{inches(d.seatHeightIn.min, d.seatHeightIn.max)}</Row>
      ) : null}
      <Row label={t('materials')}>
        {s.materials ? Object.values(s.materials).join(' · ') : <PendingValue field="materials" />}
      </Row>
      <Row label={t('weightCapacity')}>
        {s.weightCapacityLbs !== null ? (
          `${String(s.weightCapacityLbs)} lb (${String(Math.round(s.weightCapacityLbs * 0.4536))} kg)`
        ) : (
          <PendingValue field="weight_capacity" />
        )}
      </Row>
      <Row label={t('warranty')}>
        {s.warrantyYears !== null ? (
          t('warrantyYears', { years: s.warrantyYears })
        ) : (
          <PendingValue field="warranty" />
        )}
      </Row>
      <Row label={t('country')}>
        {s.countryOfOrigin ?? <PendingValue field="country_of_origin" />}
      </Row>
      <Row label={t('moq')}>{s.moq !== null ? String(s.moq) : <PendingValue field="moq" />}</Row>
      <Row label={t('com')}>
        {s.com ? (
          s.com.accepts ? (
            t('comYes', {
              yards: s.com.minYards ?? '—',
              days: s.com.extraLeadTimeDays ?? 0,
            })
          ) : (
            t('comNo')
          )
        ) : (
          <PendingValue field="com" />
        )}
      </Row>
      {s.terms ? <Row label={t('terms')}>{s.terms}</Row> : null}
    </dl>
  );
}

const DOWNLOAD_GROUP_ORDER = ['technical', 'commercial', 'sustainability', 'manuals'] as const;

function Downloads({ sheet }: { sheet: ProductSheetData }) {
  const t = useTranslations('productSheet.downloads');
  const tAsset = useTranslations('assetType');
  const f = useFormat();
  return (
    <div className="grid gap-2" data-testid="downloads">
      {DOWNLOAD_GROUP_ORDER.map((group, i) => {
        const items = sheet.downloads.filter((d) => d.group === group);
        return (
          <details
            key={group}
            open={i === 0}
            className="group rounded-md border"
            data-testid={`downloads-${group}`}
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium">
              {t(`group.${group}`)}
              <ChevronDown
                aria-hidden="true"
                className="size-4 transition-transform group-open:rotate-180"
              />
            </summary>
            <ul className="grid gap-1 border-t px-4 py-3">
              {items.length === 0 ? (
                <li className="text-sm text-muted-foreground">{t('none')}</li>
              ) : null}
              {items.map((d) => (
                <li
                  key={d.type}
                  className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm"
                >
                  <span>
                    {tAsset(d.type)}
                    {d.effectiveDate ? (
                      <span className="text-muted-foreground">
                        {' '}
                        · {t('effective', { date: f.date(d.effectiveDate) })}
                      </span>
                    ) : null}
                  </span>
                  {d.url ? (
                    <a
                      href={d.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-primary-text hover:underline"
                    >
                      <Download aria-hidden="true" className="size-4" />
                      {t('download')}
                    </a>
                  ) : d.requestField ? (
                    <PendingValue field={d.requestField} />
                  ) : (
                    <span className="text-muted-foreground italic">{t('notAvailable')}</span>
                  )}
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}

/* ───────── Ficha completa ───────── */

export function ProductSheet({
  initial,
  config = null,
  actions = null,
}: {
  initial: ProductSheetData;
  /** Acciones extra bajo la cabecera (p. ej. "Hablar con un especialista", Prompt 22). */
  actions?: ReactNode;
  /** Configurador (Prompt 17); null = sin datos de configuración (ficha como en el Prompt 13). */
  config?: ConfigData | null;
}) {
  const t = useTranslations('productSheet');
  const tg = useTranslations('productSheet.gallery');
  const tc = useTranslations('productSheet.config');
  const describe = useDescribe();
  const [selection, setSelection] = useState<ConfigAttrs>(() => config?.defaultSelection ?? {});
  const [changed, setChanged] = useState<string | null>(null);
  const [com, setCom] = useState<ComState>({ enabled: false, fabric: null });
  const [fabricBusy, setFabricBusy] = useState(false);
  const [fabricError, setFabricError] = useState<string | null>(null);
  const derived = config ? deriveConfig(config, selection, com) : null;
  const [requested, setRequested] = useState(() => new Set<SheetField>(initial.requested));
  const [busy, setBusy] = useState<SheetField | null>(null);
  const [requestError, setRequestError] = useState(false);
  const sheet = initial;

  const request = (field: SheetField) => {
    setBusy(field);
    setRequestError(false);
    api.productSheet.requestField
      .mutate({ productId: sheet.id, field })
      .then(() => {
        setRequested((prev) => new Set(prev).add(field));
      })
      .catch(() => {
        setRequestError(true);
      })
      .finally(() => {
        setBusy(null);
      });
  };

  const onFabricFile = (file: File) => {
    setFabricBusy(true);
    setFabricError(null);
    fabricFileToJpeg(file)
      .catch(() => {
        throw new Error('INVALID_FABRIC_IMAGE');
      })
      .then(({ base64, previewUrl }) =>
        api.productSheet.uploadComFabric
          .mutate({ productId: sheet.id, image: { mimeType: 'image/jpeg', base64 } })
          .then((r) => {
            setCom((c) => {
              if (c.fabric) URL.revokeObjectURL(c.fabric.previewUrl);
              return { ...c, fabric: { fabricId: r.fabricId, previewUrl } };
            });
          }),
      )
      .catch((e: unknown) => {
        const { code, message } = trpcErrorOf(e);
        setFabricError(
          message === 'INVALID_FABRIC_IMAGE'
            ? tc('com.invalidImage')
            : message === 'COM_NOT_ACCEPTED'
              ? tc('com.notAccepted')
              : code === 'PAYLOAD_TOO_LARGE'
                ? tc('com.tooLarge')
                : code === 'TOO_MANY_REQUESTS'
                  ? t('buy.rateLimited')
                  : tc('com.uploadError'),
        );
      })
      .finally(() => {
        setFabricBusy(false);
      });
  };

  const photoUrl = derived?.imageUrl ?? sheet.media.main;
  const photoAlt = `${sheet.name} — ${tg('kind.photo')}`;
  const items: GalleryItem[] = [
    {
      kind: 'photo',
      url: photoUrl,
      ...(derived?.comOn && com.fabric
        ? {
            render: (
              <ConfiguredImage src={photoUrl} fabricSrc={com.fabric.previewUrl} alt={photoAlt} />
            ),
          }
        : {}),
    },
    { kind: 'ambient', url: sheet.media.ambient },
    { kind: 'video', url: sheet.media.video },
    ...(sheet.specs.dimensions ? [{ kind: 'drawing' as const, url: null }] : []),
    { kind: 'model3d', url: sheet.media.model3d },
  ];

  const s = sheet.specs;
  return (
    <Pending.Provider value={{ requested, request, busy }}>
      <article className="grid gap-8" data-testid="product-sheet">
        {/* Breakpoints del design system: base (móvil) y sm (tablet) apilados, con la cabecera (título
            + badges) ANTES de la galería para ver certificaciones sin scroll; md (laptop) y lg
            (escritorio): galería 60% a la izquierda, panel de compra 40% a la derecha. */}
        <div className="grid gap-6 md:grid-cols-[3fr_2fr] md:grid-rows-[auto_1fr] md:gap-x-8 lg:gap-x-10">
          <div className="md:col-start-2 md:row-start-1">
            <BuyPanelHeader sheet={sheet} />
            {actions ? <div className="mt-3 flex flex-wrap gap-2">{actions}</div> : null}
          </div>
          <div className="md:col-start-1 md:row-span-2 md:row-start-1">
            <ProductGallery
              name={sheet.name}
              category={sheet.officeCategory}
              items={items}
              dimensions={sheet.specs.dimensions}
              model3dUrl={sheet.media.model3d}
            />
            {!sheet.media.model3d ? (
              <p className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                {tg('kind.model3d')}: <PendingValue field="model_3d" />
              </p>
            ) : null}
          </div>
          <div className="grid gap-4 self-start md:col-start-2 md:row-start-2">
            {config && (config.selectors.length > 0 || config.com) ? (
              <div className="rounded-lg border p-4 sm:p-5">
                <ConfiguratorPanel
                  data={config}
                  selection={selection}
                  changed={changed}
                  com={com}
                  fabricBusy={fabricBusy}
                  fabricError={fabricError}
                  onSelect={(code, value) => {
                    setSelection((prev) => ({ ...prev, [code]: value }));
                    setChanged(code);
                  }}
                  onUseVariant={(next) => {
                    setSelection(next);
                    setChanged(null);
                  }}
                  onComToggle={(enabled) => {
                    setCom((c) => ({ ...c, enabled }));
                  }}
                  onFabricFile={onFabricFile}
                />
              </div>
            ) : null}
            <BuyPanel
              sheet={sheet}
              config={
                config && derived
                  ? {
                      data: config,
                      derived,
                      input: {
                        selection,
                        com: derived.comOn && com.fabric ? { fabricId: com.fabric.fabricId } : null,
                      },
                      summary: derived.variant ? describe(config, derived.variant) : '',
                    }
                  : null
              }
            />
          </div>
        </div>

        {requestError ? (
          <p className="text-sm text-danger-foreground" role="alert">
            {t('pending.error')}
          </p>
        ) : null}

        <Tabs defaultValue="overview" className="grid gap-4">
          <TabsList className="flex w-full justify-start overflow-x-auto overflow-y-hidden">
            <TabsTrigger value="overview">{t('tabs.overview')}</TabsTrigger>
            <TabsTrigger value="specs">{t('tabs.specs')}</TabsTrigger>
            <TabsTrigger value="measures" data-testid="tab-measures">
              {t('tabs.measures')}
            </TabsTrigger>
            <TabsTrigger value="downloads">{t('tabs.downloads')}</TabsTrigger>
            <TabsTrigger value="care">{t('tabs.care')}</TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="grid max-w-3xl gap-4">
            {sheet.description ? (
              <p className="leading-relaxed">{sheet.description}</p>
            ) : (
              <p>
                {t('overview.description')}: <PendingValue field="description" />
              </p>
            )}
            <div className="grid gap-2">
              <h3 className="font-medium">{t('overview.features')}</h3>
              {sheet.keyFeatures ? (
                <ul className="grid gap-1.5">
                  {sheet.keyFeatures.map((feature) => (
                    <li key={feature} className="flex items-start gap-2 text-sm">
                      <Check
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-success-foreground"
                      />
                      {feature}
                    </li>
                  ))}
                </ul>
              ) : (
                <PendingValue field="key_features" />
              )}
            </div>
          </TabsContent>

          <TabsContent value="specs" className="max-w-3xl">
            <SpecsTable sheet={sheet} />
          </TabsContent>

          <TabsContent
            value="measures"
            className="grid gap-6 md:grid-cols-[3fr_2fr]"
            data-testid="measures-panel"
          >
            {s.dimensions ? (
              <TechnicalDrawing
                dimensions={s.dimensions}
                labels={{
                  front: tg('front'),
                  side: tg('side'),
                  width: tg('width'),
                  depth: tg('depth'),
                  height: tg('height'),
                  seat: tg('seat'),
                }}
                className="w-full rounded-md border bg-background p-2 text-foreground"
              />
            ) : (
              <p>
                {t('measures.drawing')}: <PendingValue field="dimensions" />
              </p>
            )}
            <div className="grid content-start gap-2">
              <p className="text-xs text-muted-foreground">{t('measures.note')}</p>
              <SpecsTable sheet={sheet} />
            </div>
          </TabsContent>

          <TabsContent value="downloads" className="max-w-3xl">
            <Downloads sheet={sheet} />
          </TabsContent>

          <TabsContent value="care" className="grid max-w-3xl gap-4">
            <div className="grid gap-2">
              <h3 className="font-medium">{t('care.materials')}</h3>
              {s.materials ? (
                <dl>
                  {Object.entries(s.materials).map(([part, material]) => (
                    <Row
                      key={part}
                      label={t.has(`care.part.${part}`) ? t(`care.part.${part}`) : part}
                    >
                      {material}
                    </Row>
                  ))}
                </dl>
              ) : (
                <PendingValue field="materials" />
              )}
            </div>
            <div className="grid gap-2">
              <h3 className="font-medium">{t('care.cleaning')}</h3>
              {s.careNotes ? (
                <p className="text-sm">{s.careNotes}</p>
              ) : (
                <PendingValue field="care_notes" />
              )}
            </div>
          </TabsContent>
        </Tabs>
      </article>
    </Pending.Provider>
  );
}
