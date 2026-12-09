'use client';

import type { ImportProposal } from '@gocattalog/domain';
import {
  Badge,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CertificationBadge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  EmptyState,
  ErrorState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@gocattalog/ui';
import { ArrowLeft, Check, FileSearch, X } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ManufacturerGate } from '@/components/manufacturer-gate';
import { api } from '@/lib/trpc';

import type { CatalogOptions } from '../../_components/product-editor';
import { ImportStatusBadge, ProgressBar } from '../_components/import-status';

type Inbox = Awaited<ReturnType<typeof api.catalogImport.get.query>>;
type Version = Inbox['version'];
type Item = Inbox['items'][number];

const POLL_MS = 1500;
const BATCH = 200;

const inputClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm aria-[invalid=true]:border-danger';

function errorCode(e: unknown): string {
  return e instanceof Error ? e.message : '';
}

function SourceLabel({ item }: { item: Item }) {
  const t = useTranslations('catalogImport.source');
  const ref = item.sourceRef;
  if (ref.kind === 'pdf') return <>{t('pdf', { page: ref.page })}</>;
  if (ref.kind === 'sheet') return <>{t('sheet', { sheet: ref.sheet, row: ref.row })}</>;
  return <>{t('csv', { row: ref.row })}</>;
}

/** Detalle: texto de origen y certificaciones detectadas (para verificar la extracción). */
function ItemDetails({ item }: { item: Item }) {
  const t = useTranslations('catalogImport');
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          <FileSearch aria-hidden="true" />
          {t('actions.details')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('details.title')}</DialogTitle>
          <DialogDescription>
            <SourceLabel item={item} />
            {item.data.identification.sku ? ` · ${item.data.identification.sku}` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 text-sm">
          <section className="grid gap-1">
            <h3 className="font-medium">{t('details.excerpt')}</h3>
            {item.sourceExcerpt ? (
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">
                {item.sourceExcerpt}
              </pre>
            ) : (
              <p className="text-muted-foreground">{t('details.noExcerpt')}</p>
            )}
          </section>
          <section className="grid gap-1">
            <h3 className="font-medium">{t('details.detected')}</h3>
            {item.detectedCertifications.length === 0 ? (
              <p className="text-muted-foreground">{t('details.none')}</p>
            ) : (
              <ul className="grid gap-1">
                {item.detectedCertifications.map((c, i) => (
                  <li key={`${c.text}-${String(i)}`} className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">“{c.text}”</span>
                    <span aria-hidden="true">→</span>
                    {c.code ? (
                      <>
                        <code className="text-xs">{c.code}</code>
                        <span className="text-xs text-muted-foreground">
                          ({c.via === 'explicit' ? t('details.explicit') : t('details.inferred')})
                        </span>
                      </>
                    ) : (
                      <Badge variant="warning">{t('details.unmapped')}</Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {item.warnings.length > 0 ? (
            <section className="flex flex-wrap gap-1">
              {item.warnings.map((w) => (
                <Badge key={w} variant="muted">
                  {t(`warning.${w}`)}
                </Badge>
              ))}
            </section>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ProposalRow({
  item,
  options,
  selected,
  onSelect,
  onSave,
}: {
  item: Item;
  options: CatalogOptions;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onSave: (data: ImportProposal) => Promise<void>;
}) {
  const t = useTranslations('catalogImport');
  const tAll = useTranslations();
  const d = item.data;
  const editable = item.status === 'pending';
  const [sku, setSku] = useState(d.identification.sku ?? '');
  const [name, setName] = useState(d.identification.name ?? '');
  const [price, setPrice] = useState(d.commercial.basePrice?.toString() ?? '');
  useEffect(() => {
    setSku(d.identification.sku ?? '');
    setName(d.identification.name ?? '');
    setPrice(d.commercial.basePrice?.toString() ?? '');
  }, [d]);

  const categoryLabel = (code: string) =>
    tAll.has(`officeCategory.${code}`) ? tAll(`officeCategory.${code}`) : code;
  const categories = useMemo(() => {
    const list = options.categories.map((c) => c.code);
    const current = d.identification.officeCategory;
    return current && !list.includes(current) ? [...list, current] : list;
  }, [options.categories, d.identification.officeCategory]);

  const commit = (patch: { sku?: string; name?: string; price?: string; category?: string }) => {
    const next: ImportProposal = {
      ...d,
      identification: {
        ...d.identification,
        ...(patch.sku !== undefined ? { sku: patch.sku.trim() || null } : {}),
        ...(patch.name !== undefined ? { name: patch.name.trim() || null } : {}),
        ...(patch.category !== undefined ? { officeCategory: patch.category } : {}),
      },
      commercial: {
        ...d.commercial,
        ...(patch.price !== undefined
          ? {
              basePrice:
                patch.price.trim() === '' || !Number.isFinite(Number(patch.price))
                  ? null
                  : Math.round(Number(patch.price) * 100) / 100,
            }
          : {}),
      },
    };
    if (JSON.stringify(next) === JSON.stringify(d)) return;
    void onSave(next);
  };

  const missing = new Set(item.missing);
  const label = d.identification.sku ?? d.identification.name ?? String(item.sort + 1);
  const columnsT = (k: string) => t(`columns.${k}`);

  return (
    <TableRow data-state={selected ? 'selected' : undefined}>
      <TableCell className="w-10">
        <input
          type="checkbox"
          aria-label={t('actions.selectRow', { name: label })}
          checked={selected}
          disabled={!editable}
          onChange={(e) => {
            onSelect(e.target.checked);
          }}
        />
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
        <SourceLabel item={item} />
      </TableCell>
      <TableCell className="min-w-36">
        <input
          className={inputClass}
          aria-label={columnsT('sku')}
          aria-invalid={missing.has('sku') || item.warnings.includes('sku_exists') || undefined}
          value={sku}
          disabled={!editable}
          onChange={(e) => {
            setSku(e.target.value);
          }}
          onBlur={() => {
            commit({ sku });
          }}
        />
      </TableCell>
      <TableCell className="min-w-52">
        <input
          className={inputClass}
          aria-label={columnsT('name')}
          aria-invalid={missing.has('name') || undefined}
          value={name}
          disabled={!editable}
          onChange={(e) => {
            setName(e.target.value);
          }}
          onBlur={() => {
            commit({ name });
          }}
        />
      </TableCell>
      <TableCell className="min-w-44">
        <Select
          value={d.identification.officeCategory ?? undefined}
          disabled={!editable}
          onValueChange={(v) => {
            commit({ category: v });
          }}
        >
          <SelectTrigger
            aria-label={columnsT('category')}
            aria-invalid={
              missing.has('officeCategory') ||
              item.warnings.includes('category_not_allowed') ||
              undefined
            }
            className="h-9"
          >
            <SelectValue placeholder={t('categoryPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {categories.map((code) => (
              <SelectItem key={code} value={code}>
                {categoryLabel(code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell className="min-w-32">
        <div className="flex items-center gap-1">
          <input
            className={`${inputClass} text-end`}
            aria-label={`${columnsT('price')} (${d.commercial.currency})`}
            aria-invalid={missing.has('basePrice') || undefined}
            inputMode="decimal"
            value={price}
            disabled={!editable}
            onChange={(e) => {
              setPrice(e.target.value);
            }}
            onBlur={() => {
              commit({ price });
            }}
          />
          <span className="text-xs text-muted-foreground">{d.commercial.currency}</span>
        </div>
      </TableCell>
      <TableCell className="min-w-40">
        <div className="flex flex-wrap gap-1">
          {d.compliance.certifications.map((c) => (
            <CertificationBadge key={c.standard} code={c.standard} status={c.status} />
          ))}
        </div>
      </TableCell>
      <TableCell className="min-w-48">
        <div className="flex flex-wrap gap-1">
          {item.warnings.map((w) => (
            <Badge
              key={w}
              variant={
                w === 'sku_exists' || w === 'category_not_allowed' || w === 'sku_duplicate_in_file'
                  ? 'warning'
                  : 'muted'
              }
            >
              {t(`warning.${w}`)}
            </Badge>
          ))}
        </div>
        {item.missing.length > 0 && editable ? (
          <p className="mt-1 text-xs text-danger">
            {t('missing', { fields: item.missing.map(columnsT).join(', ') })}
          </p>
        ) : null}
      </TableCell>
      <TableCell className="min-w-36">
        <div className="grid gap-1">
          <span className="text-sm">{t(`itemStatus.${item.status}`)}</span>
          {item.error && editable ? (
            <span role="status" className="text-xs text-danger">
              {t(`outcome.${item.error}`)}
            </span>
          ) : null}
          {item.productId ? (
            <Link className="text-xs underline" href={`/catalog/${item.productId}`}>
              {t('actions.viewProduct')}
            </Link>
          ) : null}
        </div>
      </TableCell>
      <TableCell>
        <ItemDetails item={item} />
      </TableCell>
    </TableRow>
  );
}

function ImportReview({ versionId }: { versionId: string }) {
  const t = useTranslations('catalogImport');
  const tApp = useTranslations('app');
  const toast = useToast();
  const [version, setVersion] = useState<Version | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [options, setOptions] = useState<CatalogOptions | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const previousStatus = useRef<Version['status'] | null>(null);

  const load = useCallback(() => {
    setLoadFailed(false);
    Promise.all([api.catalogImport.get.query({ versionId }), api.catalogAdmin.options.query()])
      .then(([inbox, opts]) => {
        setVersion(inbox.version);
        setItems(inbox.items);
        setOptions(opts);
      })
      .catch(() => {
        setLoadFailed(true);
      });
  }, [versionId]);
  useEffect(load, [load]);

  // Sondeo del progreso mientras se procesa.
  useEffect(() => {
    if (version?.status !== 'processing') return;
    const timer = setInterval(() => {
      api.catalogImport.progress
        .query({ versionId })
        .then((v) => {
          if (v.status === 'processing') setVersion(v);
          else load();
        })
        .catch(() => undefined);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [version?.status, versionId, load]);

  // Aviso al pasar de "procesando" a "falló".
  useEffect(() => {
    if (!version) return;
    if (previousStatus.current === 'processing' && version.status === 'failed') {
      toast.toast({
        title: t('toast.failed'),
        description: version.failureReason ? t(`failure.${version.failureReason}`) : undefined,
        variant: 'error',
      });
    }
    previousStatus.current = version.status;
  }, [version, t, toast]);

  const pending = items.filter((i) => i.status === 'pending');
  const counts = {
    pending: pending.length,
    approved: items.filter((i) => i.status === 'approved').length,
    rejected: items.filter((i) => i.status === 'rejected').length,
  };

  const save = async (item: Item, data: ImportProposal) => {
    try {
      const updated = await api.catalogImport.updateItem.mutate({
        versionId,
        itemId: item.id,
        expectedUpdatedAt: item.updatedAt,
        data,
      });
      setItems((list) => list.map((i) => (i.id === updated.id ? updated : i)));
    } catch (e) {
      const stale = errorCode(e) === 'IMPORT_ITEM_STALE';
      toast.toast({ title: stale ? t('toast.stale') : t('toast.saveError'), variant: 'error' });
      load();
    }
  };

  const decide = async (kind: 'approve' | 'reject', ids: string[]) => {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      let created = 0;
      let notImported = 0;
      let rejected = 0;
      for (let i = 0; i < ids.length; i += BATCH) {
        const chunk = ids.slice(i, i + BATCH);
        if (kind === 'approve') {
          const res = await api.catalogImport.approve.mutate({ versionId, itemIds: chunk });
          created += res.created;
          notImported += res.results.filter(
            (r) => r.outcome !== 'created' && r.outcome !== 'not_pending',
          ).length;
        } else {
          rejected += (await api.catalogImport.reject.mutate({ versionId, itemIds: chunk }))
            .rejected;
        }
      }
      if (kind === 'approve') {
        if (created > 0) {
          toast.toast({ title: t('toast.approved', { count: created }), variant: 'success' });
        }
        if (notImported > 0) {
          toast.toast({
            title: t('toast.notImported', { count: notImported }),
            variant: 'warning',
          });
        }
      } else {
        toast.toast({ title: t('toast.rejected', { count: rejected }) });
      }
      setSelected(new Set());
      load();
    } catch {
      toast.toast({ title: tApp('loadError'), variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const retry = async () => {
    try {
      await api.catalogImport.retry.mutate({ versionId });
      previousStatus.current = 'processing';
      load();
    } catch (e) {
      toast.toast({
        title: t.has(`uploadError.${errorCode(e)}`)
          ? t(`uploadError.${errorCode(e)}`)
          : t('toast.failed'),
        variant: 'error',
      });
      load();
    }
  };

  if (loadFailed) return <ErrorState title={tApp('loadError')} onRetry={load} />;
  if (!version || !options) return <Skeleton className="h-96 w-full" />;

  const fileName = version.fileName ?? t('history.unnamed');

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <Link
        href="/catalog/import"
        className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'w-fit' })}
      >
        <ArrowLeft aria-hidden="true" />
        {t('actions.backToImports')}
      </Link>

      {version.status === 'processing' ? (
        <Card>
          <CardHeader>
            <h1 className="text-xl font-semibold">{t('processingTitle', { file: fileName })}</h1>
            <CardDescription>{t('processingHint')}</CardDescription>
          </CardHeader>
          <CardContent aria-live="polite">
            <ProgressBar value={version.progress} label={t(`stage.${version.stage}`)} />
          </CardContent>
        </Card>
      ) : version.status === 'failed' ? (
        <Card>
          <CardContent className="pt-6">
            <ErrorState
              title={t('failedTitle')}
              description={
                <>
                  <span className="block font-medium">{fileName}</span>
                  {version.failureReason ? t(`failure.${version.failureReason}`) : null}
                </>
              }
              onRetry={version.retryable ? () => void retry() : undefined}
            />
          </CardContent>
        </Card>
      ) : (
        <Card className="min-w-0">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
            <div className="grid gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold">{t('found', { count: items.length })}</h1>
                <ImportStatusBadge status={version.status} />
              </div>
              <CardDescription>
                {fileName} · {t('summary', counts)}
              </CardDescription>
              <p className="text-xs text-muted-foreground">{t('reviewNotice')}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy || selected.size === 0}
                onClick={() => void decide('reject', [...selected])}
              >
                <X aria-hidden="true" />
                {t('actions.rejectSelected', { count: selected.size })}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || selected.size === 0}
                onClick={() => void decide('approve', [...selected])}
              >
                <Check aria-hidden="true" />
                {t('actions.approveSelected', { count: selected.size })}
              </Button>
              <Button
                size="sm"
                disabled={busy || pending.length === 0}
                onClick={() =>
                  void decide(
                    'approve',
                    pending.map((i) => i.id),
                  )
                }
              >
                <Check aria-hidden="true" />
                {t('actions.approveAll')}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {items.length === 0 ? (
              <EmptyState title={t('found', { count: 0 })} />
            ) : (
              <div className="max-w-full overflow-x-auto">
                <Table className="min-w-[80rem]">
                  <TableCaption className="sr-only">
                    {t('found', { count: items.length })}
                  </TableCaption>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">
                        <input
                          type="checkbox"
                          aria-label={t('actions.selectAll')}
                          checked={pending.length > 0 && pending.every((i) => selected.has(i.id))}
                          disabled={pending.length === 0}
                          onChange={(e) => {
                            setSelected(
                              e.target.checked ? new Set(pending.map((i) => i.id)) : new Set(),
                            );
                          }}
                        />
                      </TableHead>
                      <TableHead>{t('columns.source')}</TableHead>
                      <TableHead>{t('columns.sku')}</TableHead>
                      <TableHead>{t('columns.name')}</TableHead>
                      <TableHead>{t('columns.category')}</TableHead>
                      <TableHead>{t('columns.price')}</TableHead>
                      <TableHead>{t('columns.certifications')}</TableHead>
                      <TableHead>{t('columns.warnings')}</TableHead>
                      <TableHead>{t('columns.status')}</TableHead>
                      <TableHead>
                        <span className="sr-only">{t('actions.details')}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((item) => (
                      <ProposalRow
                        key={item.id}
                        item={item}
                        options={options}
                        selected={selected.has(item.id)}
                        onSelect={(on) => {
                          setSelected((s) => {
                            const next = new Set(s);
                            if (on) next.add(item.id);
                            else next.delete(item.id);
                            return next;
                          });
                        }}
                        onSave={(data) => save(item, data)}
                      />
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function ReviewRoute() {
  const params = useParams<{ versionId: string }>();
  return <ImportReview versionId={params.versionId} />;
}

export default function CatalogImportReviewPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <ManufacturerGate>
          <ReviewRoute />
        </ManufacturerGate>
      </main>
    </>
  );
}
