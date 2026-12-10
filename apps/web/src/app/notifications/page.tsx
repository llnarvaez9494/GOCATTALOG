'use client';

import { Button, Card, CardContent, CardHeader, EmptyState, Skeleton } from '@gocattalog/ui';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { RoleGate } from '@/components/role-gate';
import { formatDate } from '@/lib/links';
import { api } from '@/lib/trpc';

type List = Awaited<ReturnType<typeof api.notifications.list.query>>;
const KINDS = [
  'requested',
  'auto_approved',
  'approved',
  'rejected',
  'definitively_rejected',
] as const;

function NotificationsBody() {
  const t = useTranslations('links');
  const locale = useLocale();
  const [list, setList] = useState<List | null>(null);
  const load = useCallback(async () => {
    setList(await api.notifications.list.query());
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <h1 className="text-base leading-tight font-semibold">{t('notifications.title')}</h1>
        {list && list.unread > 0 ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void api.notifications.markRead.mutate({}).then(load);
            }}
          >
            {t('notifications.markAll')}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        {list === null ? (
          <Skeleton className="h-32 w-full" />
        ) : list.items.length === 0 ? (
          <EmptyState title={t('notifications.empty')} />
        ) : (
          <ul className="grid gap-2">
            {list.items.map((n) => {
              const kind = n.kind.replace('designer_link.', '');
              const p = n.payload as Record<string, string | undefined>;
              const toDesigner =
                kind === 'approved' || kind === 'rejected' || kind === 'definitively_rejected';
              const text = (KINDS as readonly string[]).includes(kind)
                ? t(`notifications.${kind as (typeof KINDS)[number]}`, {
                    designer: p.designerName ?? '',
                    company: p.company ?? '',
                    tenant: p.tenantName ?? '',
                  })
                : n.kind;
              return (
                <li
                  key={n.id}
                  className={`flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm ${n.readAt ? '' : 'border-primary'}`}
                >
                  <Link
                    href={toDesigner ? '/links' : '/designers'}
                    className="font-medium underline-offset-4 hover:underline"
                  >
                    {text}
                  </Link>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {formatDate(n.createdAt, locale)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export default function NotificationsPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <RoleGate roles={['designer', 'manufacturer', 'dealer', 'admin']} deniedKey="notDesigner">
          <NotificationsBody />
        </RoleGate>
      </main>
    </>
  );
}
