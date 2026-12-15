'use client';

import { EmptyState, ErrorState, Skeleton } from '@gocattalog/ui';
import { ShoppingCart } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { notifyCartChanged } from '@/lib/cart';
import { api } from '@/lib/trpc';

import { CartSectionCard } from './cart-section';

export type CartData = Awaited<ReturnType<typeof api.cart.get.query>>;
export type CartSectionData = CartData['sections'][number];
export type CartLineData = CartSectionData['lines'][number];

/**
 * Carrito: una sección por fabricante (cada una es una cotización en borrador). Los precios,
 * el checker, la instalación y la elegibilidad de compra directa vienen calculados del servidor;
 * tras cada cambio se vuelve a leer el carrito.
 */
export function CartView() {
  const t = useTranslations('cart');
  const [data, setData] = useState<CartData | null>(null);
  const [failed, setFailed] = useState(false);

  // Varias secciones pueden releer a la vez: solo cuenta la respuesta de la ÚLTIMA petición.
  const latest = useRef(0);
  const load = useCallback(() => {
    const request = ++latest.current;
    return api.cart.get
      .query()
      .then((d) => {
        if (request !== latest.current) return;
        setData(d);
        setFailed(false);
      })
      .catch(() => {
        if (request === latest.current) setFailed(true);
      });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = useCallback(() => {
    notifyCartChanged();
    return load();
  }, [load]);

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      {failed && !data ? (
        <ErrorState
          title={t('loadError')}
          onRetry={() => {
            void load();
          }}
        />
      ) : !data ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
      ) : data.sections.length === 0 ? (
        <div data-testid="cart-empty">
          <EmptyState
            icon={ShoppingCart}
            title={t('empty.title')}
            description={t('empty.body')}
            action={
              <Link
                href="/finder"
                className="text-sm font-medium text-primary-text underline-offset-4 hover:underline"
              >
                {t('empty.cta')}
              </Link>
            }
          />
        </div>
      ) : (
        data.sections.map((section) => (
          <CartSectionCard
            key={section.quoteId}
            section={section}
            contactDefaults={data.contactDefaults}
            onChanged={changed}
          />
        ))
      )}
    </div>
  );
}
