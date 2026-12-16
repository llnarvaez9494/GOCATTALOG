'use client';

import {
  Badge,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  Skeleton,
} from '@gocattalog/ui';
import { FileUp, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ManufacturerGate } from '@/components/manufacturer-gate';
import { useSession } from '@/lib/session';
import { api } from '@/lib/trpc';

/** Panel tras el onboarding: acceso al catálogo (Prompt 07). */
function DashboardBody() {
  const t = useTranslations('app');
  const logistics = useTranslations('logistics');
  const specialist = useTranslations('specialist.inbox');
  const router = useRouter();
  const { me } = useSession();
  const onboarding = me?.tenant?.onboarding;

  useEffect(() => {
    if (onboarding && !onboarding.completed) router.replace('/onboarding');
  }, [onboarding, router]);

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <h1 className="text-base leading-tight font-semibold">{t('dashboardTitle')}</h1>
          <CardDescription>{t('dashboardDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Badge variant="outline">{t('subscriptionNone')}</Badge>
          <Link href="/catalog" className={buttonVariants({ size: 'sm' })}>
            {t('manageCatalog')}
          </Link>
          <Link
            href="/onboarding?review=1"
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            {t('editOnboarding')}
          </Link>
          <Link href="/designers" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            {t('manageDesigners')}
          </Link>
          <Link href="/logistics" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            {logistics('nav')}
          </Link>
          <Link
            href="/specialist-inquiries"
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            {specialist('nav')}
          </Link>
        </CardContent>
      </Card>
      <CatalogQuickAction />
    </div>
  );
}

/**
 * Tarjeta de acción rápida (Prompt 10): "Cargar Catálogo" sin productos, "Actualizar
 * Catálogo" con productos. Ambas llevan a /catalog/import.
 */
function CatalogQuickAction() {
  const t = useTranslations('app');
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    api.catalogAdmin.list
      .query({})
      .then((list) => {
        setCount(list.rows.length);
      })
      .catch(() => {
        setCount(null);
      });
  }, []);
  if (count === null) return <Skeleton className="h-32 w-full" />;
  const empty = count === 0;
  return (
    <Card data-testid="catalog-quick-action">
      <CardHeader className="flex flex-row items-center gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          {empty ? (
            <FileUp className="size-6" aria-hidden="true" />
          ) : (
            <RefreshCw className="size-6" aria-hidden="true" />
          )}
        </span>
        <div className="grid gap-1">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {t('quickActionsTitle')}
          </p>
          <h2 className="text-lg font-semibold">
            {empty ? t('quickLoadTitle') : t('quickUpdateTitle')}
          </h2>
          <CardDescription>
            {empty ? t('quickLoadDescription') : t('quickUpdateDescription', { count })}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <Link href="/catalog/import" className={buttonVariants({ size: 'md' })}>
          {empty ? t('quickLoadTitle') : t('quickUpdateTitle')}
        </Link>
      </CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <ManufacturerGate>
          <DashboardBody />
        </ManufacturerGate>
      </main>
    </>
  );
}
