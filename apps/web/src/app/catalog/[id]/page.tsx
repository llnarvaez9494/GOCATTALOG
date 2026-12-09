'use client';

import { ErrorState, Skeleton } from '@gocattalog/ui';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ManufacturerGate } from '@/components/manufacturer-gate';
import { api, trpcErrorOf } from '@/lib/trpc';

import {
  ProductEditor,
  type CatalogOptions,
  type ProductAggregate,
} from '../_components/product-editor';

function EditProduct({ id }: { id: string }) {
  const t = useTranslations();
  const [data, setData] = useState<{ options: CatalogOptions; aggregate: ProductAggregate } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    Promise.all([api.catalogAdmin.options.query(), api.catalogAdmin.get.query({ id })])
      .then(([options, aggregate]) => {
        setData({ options, aggregate });
      })
      .catch((e: unknown) => {
        setError(trpcErrorOf(e).code === 'NOT_FOUND' ? 'notFound' : 'load');
      });
  }, [id]);
  useEffect(load, [load]);
  if (error === 'notFound')
    return <ErrorState title={t('catalog.errors.server.PRODUCT_NOT_FOUND')} />;
  if (error) return <ErrorState title={t('app.loadError')} onRetry={load} />;
  if (!data) return <Skeleton className="h-96 w-full" />;
  // key: al recargar tras guardar, el formulario se vuelve a montar con lo guardado.
  return (
    <ProductEditor
      key={data.aggregate.meta.updatedAt + data.aggregate.meta.status}
      options={data.options}
      aggregate={data.aggregate}
      onSaved={load}
    />
  );
}

export default function EditProductPage() {
  const params = useParams<{ id: string }>();
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <ManufacturerGate>
          <EditProduct id={params.id} />
        </ManufacturerGate>
      </main>
    </>
  );
}
