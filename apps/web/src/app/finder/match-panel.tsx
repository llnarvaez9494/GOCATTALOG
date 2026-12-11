'use client';

import {
  activeFilterCount,
  MATCH_CERTIFICATION_FILTERS,
  MATCH_CROP_MAX_EDGE,
  type DetectedOfficeObject,
  type MatchFilters,
} from '@gocattalog/domain';
import { Badge, Button, Card, CardContent, Skeleton, StatusBadge } from '@gocattalog/ui';
import {
  AlertTriangle,
  ImageOff,
  RotateCcw,
  SearchX,
  SlidersHorizontal,
  Wand2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { api, trpcErrorOf } from '@/lib/trpc';

import { ReplacePanel, type ReplaceProduct } from './replace-panel';

export type MatchData = Awaited<ReturnType<typeof api.finderMatch.search.query>>;
type MatchError = 'crop' | 'noCategory' | 'embed' | 'rateLimited' | 'network';

/** Margen alrededor de la caja detectada: el recorte incluye un poco de contexto. */
const CROP_PADDING = 0.04;
const JPEG_QUALITY = 0.85;

/**
 * Recorta la sección de la foto que ocupa el objeto (caja normalizada 0–1) en el navegador,
 * reducida a ≤512 px de lado mayor y en JPEG: el servidor solo recibe esos bytes.
 */
export async function cropObject(
  src: string,
  box: DetectedOfficeObject['box'],
): Promise<{ mimeType: 'image/jpeg'; base64: string }> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.decoding = 'async';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => {
      resolve();
    };
    img.onerror = () => {
      reject(new Error('crop: image load failed'));
    };
    img.src = src;
  });
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const x0 = Math.max(0, box.x - CROP_PADDING) * W;
  const y0 = Math.max(0, box.y - CROP_PADDING) * H;
  const x1 = Math.min(1, box.x + box.width + CROP_PADDING) * W;
  const y1 = Math.min(1, box.y + box.height + CROP_PADDING) * H;
  const sw = Math.max(1, x1 - x0);
  const sh = Math.max(1, y1 - y0);
  const scale = Math.min(1, MATCH_CROP_MAX_EDGE / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('crop: no 2d context');
  ctx.drawImage(img, x0, y0, sw, sh, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return { mimeType: 'image/jpeg', base64 };
}

function errorOf(e: unknown): MatchError {
  const { code, message } = trpcErrorOf(e);
  if (code === 'TOO_MANY_REQUESTS') return 'rateLimited';
  if (message === 'NO_CATEGORY') return 'noCategory';
  if (message === 'INVALID_CROP') return 'crop';
  return code ? 'embed' : 'network';
}

export interface MatchPanelProps {
  photoId: string;
  photoUrl: string;
  object: DetectedOfficeObject;
  objectName: string;
  onClose: () => void;
  /** Se guardó un reemplazo en el proyecto (refresca "Guardadas en este proyecto"). */
  onRenderSaved?: () => void;
}

/**
 * Finder Match (Prompt 14): al elegir un objeto detectado, recorta su sección de la foto,
 * busca productos visualmente parecidos (pgvector, coseno) y los muestra re-rankeados por
 * disponibilidad y plazo. Los filtros re-consultan con el mismo vector, sin recargar la página.
 */
export function MatchPanel({
  photoId,
  photoUrl,
  object,
  objectName,
  onClose,
  onRenderSaved,
}: MatchPanelProps) {
  const [data, setData] = useState<MatchData | null>(null);
  // Producto elegido para "Reemplazar en mi foto" (Prompt 16). Los resultados quedan en memoria:
  // "Volver al catálogo" regresa a la misma lista y filtros.
  const [replacing, setReplacing] = useState<ReplaceProduct | null>(null);
  const [filters, setFilters] = useState<MatchFilters>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<MatchError | null>(null);
  const seq = useRef(0);

  const run = useCallback(
    async (nextFilters: MatchFilters, queryId: string | null) => {
      const mine = ++seq.current;
      setLoading(true);
      setError(null);
      try {
        let out: MatchData;
        if (queryId) {
          try {
            out = await api.finderMatch.search.query({ queryId, filters: nextFilters });
          } catch (e) {
            // El vector temporal venció (30 min): se vuelve a recortar y buscar.
            if (trpcErrorOf(e).message !== 'QUERY_EXPIRED') throw e;
            out = await api.finderMatch.start.mutate({
              photoId,
              objectId: object.id,
              crop: await cropObject(photoUrl, object.box),
              filters: nextFilters,
            });
          }
        } else {
          let crop: Awaited<ReturnType<typeof cropObject>>;
          try {
            crop = await cropObject(photoUrl, object.box);
          } catch {
            if (mine === seq.current) {
              setError('crop');
              setLoading(false);
            }
            return;
          }
          out = await api.finderMatch.start.mutate({
            photoId,
            objectId: object.id,
            crop,
            filters: nextFilters,
          });
        }
        if (mine !== seq.current) return;
        setData(out);
      } catch (e) {
        if (mine === seq.current) setError(errorOf(e));
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    },
    [object.box, object.id, photoId, photoUrl],
  );

  useEffect(() => {
    setData(null);
    setFilters({});
    setReplacing(null);
    if (!object.category) {
      setError('noCategory');
      setLoading(false);
      return;
    }
    void run({}, null);
  }, [object.category, run]);

  const changeFilters = (next: MatchFilters) => {
    setFilters(next);
    void run(next, data?.queryId ?? null);
  };

  if (replacing) {
    return (
      <ReplacePanel
        photoId={photoId}
        photoUrl={photoUrl}
        objectId={object.id}
        objectName={objectName}
        product={replacing}
        onBack={() => {
          setReplacing(null);
        }}
        onSaved={() => {
          onRenderSaved?.();
        }}
      />
    );
  }

  return (
    <MatchResultsView
      objectName={objectName}
      data={data}
      filters={filters}
      loading={loading}
      error={error}
      onFiltersChange={changeFilters}
      onRetry={() => {
        void run(filters, data?.queryId ?? null);
      }}
      onClose={onClose}
      onReplace={(r) => {
        setReplacing({ productId: r.productId, variantId: r.variantId, name: r.name });
      }}
    />
  );
}

export interface MatchResultsViewProps {
  objectName: string;
  data: MatchData | null;
  filters: MatchFilters;
  loading: boolean;
  error: MatchError | null;
  onFiltersChange: (filters: MatchFilters) => void;
  onRetry: () => void;
  onClose: () => void;
  /** "Reemplazar en mi foto" con este producto del catálogo (Prompt 16). */
  onReplace?: (result: MatchData['results'][number]) => void;
}

/** Vista sin estado (testeable): filtros de respaldo + lista ordenada por relevancia. */
export function MatchResultsView({
  objectName,
  data,
  filters,
  loading,
  error,
  onFiltersChange,
  onRetry,
  onClose,
  onReplace,
}: MatchResultsViewProps) {
  const t = useTranslations('finder.match');
  const results = data?.results ?? [];
  const noMatches = !loading && !error && data !== null && results.length === 0;
  const active = activeFilterCount(filters);

  return (
    <section
      className="grid gap-4 rounded-lg border p-4"
      aria-labelledby="finder-match-title"
      aria-busy={loading}
      data-testid="finder-match"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h3 id="finder-match-title" className="text-lg font-semibold">
            {t('title', { label: objectName })}
          </h3>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {loading
              ? t('searching')
              : data
                ? t('summary', { shown: results.length, total: data.filteredTotal })
                : null}
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose} aria-label={t('close')}>
          <X aria-hidden="true" />
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-[15rem_minmax(0,1fr)]">
        <MatchFiltersForm
          data={data}
          filters={filters}
          disabled={error === 'noCategory'}
          onChange={onFiltersChange}
        />

        <div className="grid content-start gap-3">
          {error ? (
            <Card className="border-danger/40">
              <CardContent
                className="grid gap-3 pt-6"
                role="alert"
                data-testid="finder-match-error"
              >
                <p className="flex items-start gap-2 text-sm">
                  <AlertTriangle
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-danger-foreground"
                  />
                  {t(`errors.${error}`)}
                </p>
                {error !== 'noCategory' ? (
                  <div>
                    <Button size="sm" onClick={onRetry}>
                      <RotateCcw aria-hidden="true" />
                      {t('retry')}
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {noMatches ? (
            <Card>
              <CardContent
                className="grid justify-items-start gap-2 pt-6"
                role="status"
                data-testid="finder-match-empty"
              >
                <p className="flex items-center gap-2 font-medium">
                  <SearchX aria-hidden="true" className="size-4" />
                  {t('empty.title')}
                </p>
                <p className="text-sm text-muted-foreground">
                  {active > 0 ? t('empty.withFilters') : t('empty.suggestFilters')}
                </p>
                {active > 0 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onFiltersChange({});
                    }}
                  >
                    {t('filters.clear')}
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {loading && results.length === 0 && !error ? (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <li key={i} className="grid gap-2">
                  <Skeleton className="aspect-[4/3] w-full" />
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-1/2" />
                </li>
              ))}
            </ul>
          ) : null}

          {results.length > 0 && !error ? (
            <ol
              className={`grid gap-3 transition-opacity sm:grid-cols-2 lg:grid-cols-3 ${loading ? 'opacity-60' : ''}`}
              aria-label={t('resultsLabel')}
              data-testid="finder-match-results"
            >
              {results.map((r, i) => (
                <li key={r.productId}>
                  <ResultCard result={r} rank={i + 1} onReplace={onReplace} />
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function ResultCard({
  result: r,
  rank,
  onReplace,
}: {
  result: MatchData['results'][number];
  rank: number;
  onReplace?: (result: MatchData['results'][number]) => void;
}) {
  const t = useTranslations('finder.match');
  const tb = useTranslations('productSheet.badge');
  const locale = useLocale();
  const [broken, setBroken] = useState(false);
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: r.price.currency });
  return (
    <div
      className="grid h-full content-between gap-2 rounded-lg border p-3"
      data-testid="finder-match-result"
    >
      <Link
        href={`/products/${r.productId}`}
        className="grid gap-2 rounded-md transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-md bg-muted">
          {broken ? (
            <ImageOff aria-hidden="true" className="size-6 text-muted-foreground" />
          ) : (
            // Imágenes del catálogo de terceros: <img> simple (sin optimizador de Next).
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={r.imageUrl}
              alt=""
              loading="lazy"
              className="size-full object-contain"
              onError={() => {
                setBroken(true);
              }}
            />
          )}
          <span className="absolute top-2 left-2 rounded-full bg-background/90 px-2 py-0.5 text-xs font-semibold">
            #{rank}
          </span>
          <span className="absolute top-2 right-2 rounded-full bg-background/90 px-2 py-0.5 text-xs">
            {t('similarity', { value: Math.round(r.similarity * 100) })}
          </span>
        </div>
        <div className="grid gap-0.5">
          <p className="font-medium leading-tight">{r.name}</p>
          <p className="text-xs text-muted-foreground">
            {r.manufacturer} · {t('sku', { sku: r.sku })}
          </p>
        </div>
        <p className="text-sm">
          <span className="text-muted-foreground">
            {r.price.visibility === 'exact' ? t('priceFrom') : t('priceFromBand')}{' '}
          </span>
          <span className="font-semibold">{money.format(Number(r.price.from))}</span>
        </p>
        <div className="flex flex-wrap gap-1">
          <StatusBadge status={r.availability} />
          {r.quickship ? <StatusBadge status="quick_ship" /> : null}
          {r.baaTaa ? <Badge variant="outline">{tb('baa_taa')}</Badge> : null}
          {r.badges.map((b) => (
            <Badge key={b} variant="outline">
              {tb(b)}
            </Badge>
          ))}
        </div>
        {r.leadTime.minWeeks !== null ? (
          <p className="text-xs text-muted-foreground">
            {r.quickship && r.quickshipDays !== null
              ? t('quickshipDays', { days: r.quickshipDays })
              : t('leadTime', {
                  min: r.leadTime.minWeeks,
                  max: r.leadTime.maxWeeks ?? r.leadTime.minWeeks,
                })}
          </p>
        ) : null}
      </Link>
      {onReplace ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            onReplace(r);
          }}
          aria-label={t('replaceLabel', { product: r.name })}
          data-testid="finder-match-replace"
        >
          <Wand2 aria-hidden="true" />
          {t('replace')}
        </Button>
      ) : null}
    </div>
  );
}

function MatchFiltersForm({
  data,
  filters,
  disabled,
  onChange,
}: {
  data: MatchData | null;
  filters: MatchFilters;
  disabled: boolean;
  onChange: (filters: MatchFilters) => void;
}) {
  const t = useTranslations('finder.match.filters');
  const tb = useTranslations('productSheet.badge');
  const set = (patch: Partial<MatchFilters>) => {
    // Sin claves vacías: false, undefined o listas vacías = filtro apagado.
    const next = Object.fromEntries(
      Object.entries({ ...filters, ...patch } as Record<string, unknown>).filter(
        ([, v]) => v !== undefined && v !== false && !(Array.isArray(v) && v.length === 0),
      ),
    ) as MatchFilters;
    onChange(next);
  };
  const toggleIn = <T extends string>(list: T[] | undefined, value: T, on: boolean) =>
    on ? [...(list ?? []), value] : (list ?? []).filter((x) => x !== value);
  const applications = data?.facets.applications ?? [];
  const active = activeFilterCount(filters);

  return (
    <form
      className="grid content-start gap-4 text-sm"
      aria-label={t('label')}
      data-testid="finder-match-filters"
      onSubmit={(e) => {
        e.preventDefault();
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-medium">
          <SlidersHorizontal aria-hidden="true" className="size-4" />
          {t('title')}
        </p>
        {active > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              onChange({});
            }}
          >
            {t('clear')}
          </Button>
        ) : null}
      </div>
      <fieldset disabled={disabled} className="grid gap-4">
        {applications.length > 0 ? (
          <FilterGroup legend={t('application')}>
            {applications.map((a) => (
              <Check
                key={a.value}
                label={`${a.value} (${String(a.count)})`}
                checked={filters.applications?.includes(a.value) ?? false}
                onChange={(on) => {
                  set({ applications: toggleIn(filters.applications, a.value, on) });
                }}
              />
            ))}
          </FilterGroup>
        ) : null}
        <FilterGroup legend={t('features')}>
          <Check
            label={t('adjustableHeight')}
            checked={filters.adjustableHeight === true}
            onChange={(on) => {
              set({ adjustableHeight: on });
            }}
            testId="finder-match-filter-adjustable"
          />
          <Check
            label={t('baaTaa')}
            checked={filters.baaTaa === true}
            onChange={(on) => {
              set({ baaTaa: on });
            }}
            testId="finder-match-filter-baa"
          />
          <Check
            label={t('quickship')}
            checked={filters.quickship === true}
            onChange={(on) => {
              set({ quickship: on });
            }}
            testId="finder-match-filter-quickship"
          />
          <Check
            label={t('com')}
            checked={filters.com === true}
            onChange={(on) => {
              set({ com: on });
            }}
          />
        </FilterGroup>
        <FilterGroup legend={t('certifications')}>
          {MATCH_CERTIFICATION_FILTERS.map((c) => (
            <Check
              key={c}
              label={tb(c)}
              checked={filters.certifications?.includes(c) ?? false}
              onChange={(on) => {
                set({ certifications: toggleIn(filters.certifications, c, on) });
              }}
            />
          ))}
        </FilterGroup>
        <FilterGroup legend={t('price')}>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label={t('priceMin')}
              value={filters.priceMin}
              placeholder={data?.facets.price ? String(data.facets.price.min) : undefined}
              onCommit={(v) => {
                set({ priceMin: v });
              }}
            />
            <NumberField
              label={t('priceMax')}
              value={filters.priceMax}
              placeholder={data?.facets.price ? String(data.facets.price.max) : undefined}
              onCommit={(v) => {
                set({ priceMax: v });
              }}
            />
          </div>
        </FilterGroup>
        <FilterGroup legend={t('maxLeadTime')}>
          <NumberField
            label={t('weeks')}
            value={filters.maxLeadTimeWeeks}
            integer
            max={104}
            onCommit={(v) => {
              set({ maxLeadTimeWeeks: v });
            }}
            testId="finder-match-filter-lead"
          />
        </FilterGroup>
      </fieldset>
    </form>
  );
}

function FilterGroup({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}

function Check({
  label,
  checked,
  onChange,
  testId,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  testId?: string;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2">
      <input
        type="checkbox"
        className="size-4 accent-primary"
        checked={checked}
        data-testid={testId}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
      />
      <span className="first-letter:uppercase">{label}</span>
    </label>
  );
}

/** Campo numérico que aplica al salir o con Enter (no re-busca en cada tecla). */
function NumberField({
  label,
  value,
  placeholder,
  integer = false,
  max,
  onCommit,
  testId,
}: {
  label: string;
  value: number | undefined;
  placeholder?: string | undefined;
  integer?: boolean;
  max?: number;
  onCommit: (value: number | undefined) => void;
  testId?: string;
}) {
  const [draft, setDraft] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    setDraft(value === undefined ? '' : String(value));
  }, [value]);
  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === '') {
      if (value !== undefined) onCommit(undefined);
      return;
    }
    let n = Number(trimmed);
    if (!Number.isFinite(n) || n < 0) {
      setDraft(value === undefined ? '' : String(value));
      return;
    }
    if (integer) n = Math.round(n);
    if (max !== undefined) n = Math.min(max, n);
    if (n !== value) onCommit(n);
  };
  return (
    <label className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        step={integer ? 1 : 'any'}
        value={draft}
        placeholder={placeholder}
        data-testid={testId}
        className="h-9 w-full rounded-md border border-input bg-background px-2"
        onChange={(e) => {
          setDraft(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
      />
    </label>
  );
}
