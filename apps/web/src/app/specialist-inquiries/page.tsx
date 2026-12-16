'use client';

import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  EmptyState,
  ErrorState,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gocattalog/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { RoleGate } from '@/components/role-gate';
import { formatDate } from '@/lib/links';
import { api } from '@/lib/trpc';

type Inbox = Awaited<ReturnType<typeof api.specialist.inbox.query>>;

const STATUS_VARIANT = { open: 'warning', answered: 'success', closed: 'muted' } as const;

/** Bandeja "Hablar con un especialista" del fabricante / dealer (Prompt 22). */
function InboxBody() {
  const t = useTranslations('specialist.inbox');
  const locale = useLocale();
  const [rows, setRows] = useState<Inbox | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    api.specialist.inbox
      .query({ limit: 100 })
      .then(setRows)
      .catch(() => {
        setFailed(true);
      });
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (failed) return <ErrorState title={t('loadError')} onRetry={load} />;
  return (
    <Card>
      <CardHeader>
        <h1 className="text-base leading-tight font-semibold">{t('title')}</h1>
        <CardDescription>{t('subtitle')}</CardDescription>
      </CardHeader>
      <CardContent>
        {rows === null ? (
          <Skeleton className="h-40 w-full" />
        ) : rows.length === 0 ? (
          <EmptyState title={t('empty')} />
        ) : (
          <Table data-testid="specialist-inbox">
            <TableHeader>
              <TableRow>
                <TableHead>{t('date')}</TableHead>
                <TableHead>{t('designer')}</TableHead>
                <TableHead>{t('product')}</TableHead>
                <TableHead>{t('message')}</TableHead>
                <TableHead>{t('status')}</TableHead>
                <TableHead>
                  <span className="sr-only">{t('actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} data-testid="specialist-inquiry-row">
                  <TableCell className="whitespace-nowrap">
                    {formatDate(r.createdAt, locale)}
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">{r.designerName ?? r.designerEmail}</div>
                    <div className="text-xs text-muted-foreground">
                      {[r.designerCompany, r.designerEmail].filter(Boolean).join(' · ')}
                    </div>
                  </TableCell>
                  <TableCell>
                    {r.productName ? (
                      <>
                        <div>{r.productName}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {r.productSku}
                        </div>
                      </>
                    ) : r.quoteRef ? (
                      t('quote', { ref: r.quoteRef })
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell className="max-w-md whitespace-pre-wrap">{r.message}</TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[r.status]} data-testid="specialist-status">
                      {t(`statusValue.${r.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {r.status === 'open' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === r.id}
                        data-testid="specialist-mark-answered"
                        onClick={() => {
                          setBusyId(r.id);
                          api.specialist.markAnswered
                            .mutate({ inquiryId: r.id })
                            .then(load)
                            .catch(load)
                            .finally(() => {
                              setBusyId(null);
                            });
                        }}
                      >
                        {t('markAnswered')}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export default function SpecialistInquiriesPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <RoleGate roles={['manufacturer', 'dealer']} deniedKey="notTenantMember">
          <InboxBody />
        </RoleGate>
      </main>
    </>
  );
}
