'use client';

import { ErrorState, Skeleton } from '@gocattalog/ui';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import type { ConfigData } from '@/components/product-sheet/configurator';
import { ProductSheet, type ProductSheetData } from '@/components/product-sheet/sheet';
import { RoleGate } from '@/components/role-gate';
import { SpecialistButton } from '@/components/specialist-dialog';
import { useSession } from '@/lib/session';
import { api, trpcErrorOf } from '@/lib/trpc';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; sheet: ProductSheetData; config: ConfigData | null }
  | { status: 'error'; notFound: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ficha de producto del diseñador (Prompt 13) con configurador (Prompt 17): /products/<id>. */
function ProductSheetLoader({ productId }: { productId: string }) {
  const t = useTranslations('productSheet');
  const categories = useTranslations('officeCategory');
  const { me } = useSession();
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  const load = useCallback(() => {
    setState({ status: 'loading' });
    // ?variant=<id>: llega desde el Finder ("Personalizar") con esa variante preseleccionada.
    const variant = new URLSearchParams(window.location.search).get('variant');
    const variantId = variant && UUID.test(variant) ? variant : undefined;
    Promise.all([
      api.productSheet.get.query({ productId }),
      // Sin configurador la ficha sigue funcionando (precio "desde", como antes).
      api.productSheet.configuration
        .query({ productId, ...(variantId ? { variantId } : {}) })
        .catch(() => null),
    ])
      .then(([sheet, config]) => {
        setState({ status: 'ready', sheet, config });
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
  const { sheet } = state;
  return (
    <ProductSheet
      initial={sheet}
      config={state.config}
      actions={
        me?.user.role === 'designer' ? (
          <SpecialistButton
            context={{
              kind: 'product',
              productId,
              name: sheet.name,
              sku: sheet.sku,
              category: categories.has(sheet.officeCategory)
                ? categories(sheet.officeCategory)
                : sheet.officeCategory,
            }}
          />
        ) : null
      }
    />
  );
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
