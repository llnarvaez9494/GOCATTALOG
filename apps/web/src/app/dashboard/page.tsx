'use client';

import {
  Badge,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from '@gocattalog/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';

import { AppHeader } from '@/components/app-header';
import { ManufacturerGate } from '@/components/manufacturer-gate';
import { useSession } from '@/lib/session';

/** Panel tras el onboarding: acceso al catálogo (Prompt 07). */
function DashboardBody() {
  const t = useTranslations('app');
  const router = useRouter();
  const { me } = useSession();
  const onboarding = me?.tenant?.onboarding;

  useEffect(() => {
    if (onboarding && !onboarding.completed) router.replace('/onboarding');
  }, [onboarding, router]);

  return (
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
