'use client';

import { ErrorState, Skeleton } from '@gocattalog/ui';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ProductSheet, type ProductSheetData } from '@/components/product-sheet/sheet';
import { RoleGate } from '@/components/role-gate';
import { api, trpcErrorOf } from '@/lib/trpc';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; sheet: ProductSheetData }
  | { status: 'error'; notFound: boolean };

/** Ficha de producto del diseñador (Prompt 13): /products/<id>. */
function ProductSheetLoader({ productId }: { productId: string }) {
  const t = useTranslations('productSheet');
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  const load = useCallback(() => {
    setState({ status: 'loading' });
    api.productSheet.get
      .query({ productId })
      .then((sheet) => {
        setState({ status: 'ready', sheet });
      })
      .catch((e: unknown) => {
        const { code } = trpcErrorOf(e);
        setState({ status: 'error', notFound: code === 'NOT_FOUND' || code === 'BAD_REQUEST' });
      });
  }, [productId]);

  useEffect(() => {
    load();
  }, [load]);

  if (state.status === 'loading') {
    return (
      <div className="grid gap-6 md:grid-cols-[3fr_2fr]" aria-busy="true">
        <Skeleton className="aspect-[4/3] w-full" />
        <div className="grid content-start gap-3">
          <Skeleton className="h-8 w-3/4" />
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-48 w-full" />
        </div>
      </div>
    );
  }
  if (state.status === 'error') {
    return state.notFound ? (
      <ErrorState title={t('notFound')} />
    ) : (
      <ErrorState title={t('loadError')} onRetry={load} />
    );
  }
  return <ProductSheet initial={state.sheet} />;
}

export default function ProductSheetPage() {
  const params = useParams<{ productId: string }>();
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-10">
        <RoleGate roles={['designer', 'admin', 'manufacturer', 'dealer']} deniedKey="notDesigner">
          <ProductSheetLoader productId={params.productId} />
        </RoleGate>
      </main>
    </>
  );
}
