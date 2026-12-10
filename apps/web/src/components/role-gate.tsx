'use client';

import type { UserRole } from '@gocattalog/domain';
import { ErrorState, Skeleton } from '@gocattalog/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, type ReactNode } from 'react';

import { useSession } from '@/lib/session';

/** Pantalla para ciertos roles: sin sesión → /login (y vuelve); otro rol → aviso. */
export function RoleGate({
  roles,
  deniedKey,
  children,
}: {
  roles: readonly UserRole[];
  deniedKey: 'notDesigner' | 'notTenantMember';
  children: ReactNode;
}) {
  const t = useTranslations('app');
  const router = useRouter();
  const { status, me } = useSession();

  useEffect(() => {
    if (status === 'anonymous') {
      router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
    }
  }, [status, router]);

  if (status !== 'authenticated' || !me) return <Skeleton className="h-64 w-full" />;
  if (!roles.includes(me.user.role)) return <ErrorState title={t(deniedKey)} />;
  return <>{children}</>;
}
