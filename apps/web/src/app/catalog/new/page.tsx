'use client';

import { ErrorState, Skeleton } from '@gocattalog/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ManufacturerGate } from '@/components/manufacturer-gate';
import { api } from '@/lib/trpc';

import { ProductEditor, type CatalogOptions } from '../_components/product-editor';

function NewProduct() {
  const t = useTranslations('app');
  const [options, setOptions] = useState<CatalogOptions | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    api.catalogAdmin.options
      .query()
      .then(setOptions)
      .catch(() => {
        setFailed(true);
      });
  }, []);
  useEffect(load, [load]);
  if (failed) return <ErrorState title={t('loadError')} onRetry={load} />;
  if (!options) return <Skeleton className="h-96 w-full" />;
  return <ProductEditor options={options} aggregate={null} />;
}

export default function NewProductPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <ManufacturerGate>
          <NewProduct />
        </ManufacturerGate>
      </main>
    </>
  );
}
