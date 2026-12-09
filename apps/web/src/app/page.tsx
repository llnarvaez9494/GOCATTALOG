'use client';

import { APP_NAME } from '@gocattalog/domain';
import { Button, LocaleSwitcher } from '@gocattalog/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

/** Marcador de posición (la Home real llega en un prompt posterior). */
export default function HomePage() {
  const t = useTranslations('home');
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-10 sm:px-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-primary-text">{APP_NAME}</h1>
        <LocaleSwitcher />
      </div>
      <p className="text-muted-foreground">{t('description')}</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href="/login">{t('signIn')}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/design-system">{t('designSystemLink')}</Link>
        </Button>
      </div>
    </main>
  );
}
