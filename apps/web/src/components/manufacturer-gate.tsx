'use client';

import { ErrorState, Skeleton } from '@gocattalog/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, type ReactNode } from 'react';

import { useSession } from '@/lib/session';

/** Pantallas de fabricante: sin sesión → /login; otro rol → aviso. */
export function ManufacturerGate({ children }: { children: ReactNode }) {
  const t = useTranslations('app');
  const router = useRouter();
  const { status, me } = useSession();

  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
  }, [status, router]);

  if (status !== 'authenticated' || !me) return <Skeleton className="h-64 w-full" />;
  if (me.user.role !== 'manufacturer') return <ErrorState title={t('notManufacturer')} />;
  return <>{children}</>;
}
