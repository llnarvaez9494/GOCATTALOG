'use client';

import { Card, CardContent } from '@gocattalog/ui';
import { Images } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { api } from '@/lib/trpc';

type SavedRender = Awaited<ReturnType<typeof api.finderReplace.history.query>>[number];

/**
 * Histórico del proyecto (Prompt 16): los reemplazos que el diseñador guardó con
 * "Guardar en el proyecto". `version` cambia cada vez que se guarda uno nuevo.
 */
export function SavedRenders({ projectId, version }: { projectId: string; version: number }) {
  const t = useTranslations('finder.swap.history');
  const [items, setItems] = useState<SavedRender[] | null>(null);

  useEffect(() => {
    let alive = true;
    api.finderReplace.history
      .query({ projectId })
      .then((rows) => {
        if (alive) setItems(rows);
      })
      .catch(() => {
        if (alive) setItems([]);
      });
    return () => {
      alive = false;
    };
  }, [projectId, version]);

  if (!items || items.length === 0) return null;
  return (
    <Card>
      <CardContent className="grid gap-3 pt-6" data-testid="finder-saved-renders">
        <h3 className="flex items-center gap-2 font-semibold">
          <Images aria-hidden="true" className="size-4" />
          {t('title', { count: items.length })}
        </h3>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((item) => (
            <li key={item.render?.id} className="grid gap-1">
              {item.render?.viewUrl ? (
                <a href={item.render.viewUrl} target="_blank" rel="noreferrer">
                  {/* Fotos privadas firmadas: <img> simple (sin optimizador de Next). */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.render.viewUrl}
                    alt={t('alt', { product: item.product.name })}
                    loading="lazy"
                    className="aspect-[4/3] w-full rounded-md object-cover"
                  />
                </a>
              ) : null}
              <Link
                href={`/products/${item.product.id}`}
                className="text-sm font-medium underline-offset-2 hover:underline"
              >
                {item.product.name}
              </Link>
              <span className="text-xs text-muted-foreground">{item.product.sku}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
