'use client';

import { triStateOf } from '@gocattalog/domain';
import {
  Badge,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  DataTable,
  ErrorState,
  PendingBadge,
  ProductStatusBadge,
  Skeleton,
  type DataTableColumn,
} from '@gocattalog/ui';
import { FileSpreadsheet, FileUp, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ManufacturerGate } from '@/components/manufacturer-gate';
import { api } from '@/lib/trpc';

import type { CatalogOptions } from './_components/product-editor';

type ListResult = Awaited<ReturnType<typeof api.catalogAdmin.list.query>>;
type Row = ListResult['rows'][number];

/**
 * Catálogo sin productos (Prompt 10): en lugar de una tabla vacía, una invitación clara a
 * subir el catálogo. Lleva a /catalog/import; nada se crea ni se aprueba solo.
 */
function CatalogEmptyState() {
  const tc = useTranslations('catalog');
  return (
    <section
      data-testid="catalog-empty-state"
      className="flex flex-col items-center gap-4 rounded-lg border border-dashed px-6 py-14 text-center"
    >
      <span className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
        <FileSpreadsheet className="size-7" aria-hidden="true" />
      </span>
      <h2 className="text-2xl font-semibold">{tc('emptyTitle')}</h2>
      <p className="max-w-xl text-sm text-muted-foreground">{tc('emptyDescription')}</p>
      <Link
        href="/catalog/import"
        className={buttonVariants({ size: 'lg' })}
        data-testid="catalog-empty-upload"
      >
        <FileUp aria-hidden="true" />
        {tc('emptyUpload')}
      </Link>
      <p className="text-xs text-muted-foreground">{tc('emptySteps')}</p>
      <Link href="/catalog/new" className={buttonVariants({ size: 'sm', variant: 'link' })}>
        <Plus aria-hidden="true" />
        {tc('emptyManual')}
      </Link>
    </section>
  );
}

function CatalogList() {
  const t = useTranslations();
  const tc = useTranslations('catalog');
  const format = useFormatter();
  const router = useRouter();
  const [data, setData] = useState<{ list: ListResult; options: CatalogOptions } | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([api.catalogAdmin.list.query({}), api.catalogAdmin.options.query()])
      .then(([list, options]) => {
        setData({ list, options });
      })
      .catch(() => {
        setFailed(true);
      });
  }, []);
  useEffect(load, [load]);

  const columns = useMemo((): DataTableColumn<Row>[] => {
    if (!data) return [];
    const tri = (v: boolean | null) => triStateOf(v);
    const triOptions = (['yes', 'no', 'pending'] as const).map((value) => ({
      value,
      label: tc(`tri.${value}`),
    }));
    const categoryLabel = (code: string) =>
      t.has(`officeCategory.${code}`) ? t(`officeCategory.${code}`) : code;
    const categories = [...new Set(data.list.rows.map((r) => r.officeCategory))];
    const types = [...new Set(data.list.rows.map((r) => r.type).filter((x): x is string => !!x))];
    const triCell = (v: boolean | null) =>
      v === null ? <PendingBadge short /> : tc(`tri.${tri(v)}`);
    return [
      {
        id: 'sku',
        header: tc('columns.sku'),
        value: (r) => r.sku,
        width: 'minmax(9rem, 1fr)',
      },
      {
        id: 'name',
        header: tc('columns.name'),
        value: (r) => r.name,
        width: 'minmax(12rem, 2fr)',
      },
      {
        id: 'category',
        header: tc('columns.category'),
        value: (r) => r.officeCategory,
        cell: (r) => categoryLabel(r.officeCategory),
        filterOptions: categories.map((value) => ({ value, label: categoryLabel(value) })),
      },
      {
        id: 'type',
        header: tc('columns.type'),
        value: (r) => r.type ?? '',
        cell: (r) => r.type ?? <PendingBadge short />,
        filterOptions: types.map((value) => ({ value, label: value })),
      },
      {
        id: 'status',
        header: tc('columns.status'),
        value: (r) => r.status,
        cell: (r) => <ProductStatusBadge status={r.status} />,
        filterOptions: (['draft', 'active', 'discontinued'] as const).map((value) => ({
          value,
          label: t(`productStatus.${value}`),
        })),
      },
      {
        id: 'quickship',
        header: tc('columns.quickship'),
        value: (r) => tri(r.quickship),
        cell: (r) => triCell(r.quickship),
        filterOptions: triOptions,
        width: 'minmax(7rem, 0.7fr)',
      },
      {
        id: 'baaTaa',
        header: tc('columns.baaTaa'),
        value: (r) => tri(r.baaTaaCompliant),
        cell: (r) => triCell(r.baaTaaCompliant),
        filterOptions: triOptions,
        width: 'minmax(7rem, 0.7fr)',
      },
      {
        id: 'price',
        header: tc('columns.price'),
        value: (r) => r.basePrice,
        cell: (r) => format.number(r.basePrice, { style: 'currency', currency: r.currency }),
        align: 'end',
      },
      {
        id: 'pending',
        header: tc('columns.pending'),
        value: (r) => r.pendingFieldCount + r.pendingAssetCount,
        cell: (r) =>
          r.pendingFieldCount + r.pendingAssetCount === 0 ? (
            <Badge variant="success">0</Badge>
          ) : (
            <Badge variant="muted">
              {tc('pendingCount', { fields: r.pendingFieldCount, assets: r.pendingAssetCount })}
            </Badge>
          ),
        width: 'minmax(10rem, 1fr)',
      },
    ];
  }, [data, t, tc, format]);

  if (failed) return <ErrorState title={t('app.loadError')} onRetry={load} />;
  if (!data) return <Skeleton className="h-96 w-full" />;
  const empty = data.list.rows.length === 0;

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
          <div className="grid gap-1">
            <h1 className="text-xl font-semibold">{tc('title')}</h1>
            <CardDescription>{tc('description')}</CardDescription>
          </div>
          {empty ? null : (
            <div className="flex flex-wrap gap-2">
              <Link
                href="/catalog/import"
                className={buttonVariants({ size: 'sm' })}
                data-testid="catalog-import-top"
              >
                <FileUp aria-hidden="true" />
                {t('catalogImport.open')}
              </Link>
              <Link
                href="/catalog/new"
                className={buttonVariants({ size: 'sm', variant: 'outline' })}
              >
                <Plus aria-hidden="true" />
                {tc('newProduct')}
              </Link>
            </div>
          )}
        </CardHeader>
        <CardContent>
          {empty ? (
            <CatalogEmptyState />
          ) : (
            <>
              <DataTable
                id="catalog-admin"
                caption={tc('tableCaption')}
                columns={columns}
                rows={data.list.rows}
                getRowId={(r) => r.id}
                onRowActivate={(r) => {
                  router.push(`/catalog/${r.id}`);
                }}
                height={560}
                minWidth="72rem"
              />
              {data.list.truncated ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  {tc('truncated', { count: data.list.rows.length })}
                </p>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function CatalogPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <ManufacturerGate>
          <CatalogList />
        </ManufacturerGate>
      </main>
    </>
  );
}
