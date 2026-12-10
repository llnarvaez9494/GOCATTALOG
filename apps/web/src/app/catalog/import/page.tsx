'use client';

import {
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  EmptyState,
  ErrorState,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@gocattalog/ui';
import { ArrowLeft, FileUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ManufacturerGate } from '@/components/manufacturer-gate';
import { api, UploadError, uploadCatalogImport } from '@/lib/trpc';

import { ImportStatusBadge } from './_components/import-status';

type History = Awaited<ReturnType<typeof api.catalogImport.list.query>>;

const ACCEPT =
  '.xlsx,.csv,.pdf,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function ImportHome() {
  const t = useTranslations('catalogImport');
  const tApp = useTranslations('app');
  const tCatalog = useTranslations('catalog');
  const format = useFormatter();
  const router = useRouter();
  const toast = useToast();
  const inputId = useId();
  const [history, setHistory] = useState<History | null>(null);
  const [failed, setFailed] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  /** Prompt 09: un Excel/CSV suele ser el catálogo completo; un PDF, una ficha suelta. */
  const [scope, setScope] = useState<'full' | 'partial'>('full');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    api.catalogImport.list
      .query()
      .then(setHistory)
      .catch(() => {
        setFailed(true);
      });
  }, []);
  useEffect(load, [load]);

  const submit = async () => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const { versionId } = await uploadCatalogImport(file, scope);
      router.push(`/catalog/import/${versionId}`);
    } catch (e) {
      const code = e instanceof UploadError ? e.code : 'generic';
      const known = t.has(`uploadError.${code}`) ? code : 'generic';
      setError(t(`uploadError.${known}`));
      toast.toast({ title: t(`uploadError.${known}`), variant: 'error' });
      if (e instanceof UploadError && e.versionId) load();
      setUploading(false);
    }
  };

  return (
    <div className="grid gap-6">
      <Link
        href="/catalog"
        className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'w-fit' })}
      >
        <ArrowLeft aria-hidden="true" />
        {tCatalog('backToList')}
      </Link>
      <Card>
        <CardHeader>
          <h1 className="text-xl font-semibold">{t('title')}</h1>
          <CardDescription>{t('description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="grid gap-1.5">
              <label htmlFor={inputId} className="text-sm font-medium">
                {t('upload.label')}
              </label>
              <input
                id={inputId}
                type="file"
                accept={ACCEPT}
                aria-describedby={`${inputId}-hint`}
                aria-invalid={error ? true : undefined}
                className="block w-full rounded-md border border-input bg-background text-sm file:mr-3 file:border-0 file:bg-secondary file:px-3 file:py-2 file:text-secondary-foreground"
                onChange={(e) => {
                  const next = e.target.files?.[0] ?? null;
                  setFile(next);
                  setScope(next?.name.toLowerCase().endsWith('.pdf') ? 'partial' : 'full');
                  setError(null);
                }}
              />
              <p id={`${inputId}-hint`} className="text-xs text-muted-foreground">
                {t('upload.hint')}
              </p>
              <fieldset className="mt-2 grid gap-1.5">
                <legend className="text-sm font-medium">{t('scope.label')}</legend>
                {(['full', 'partial'] as const).map((value) => (
                  <label key={value} className="flex items-start gap-2 text-sm">
                    <input
                      type="radio"
                      name="scope"
                      value={value}
                      checked={scope === value}
                      onChange={() => {
                        setScope(value);
                      }}
                      className="mt-1"
                    />
                    <span>
                      <span className="font-medium">{t(`scope.${value}`)}</span>
                      <span className="block text-xs text-muted-foreground">
                        {t(`scope.${value}Hint`)}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {error ? (
                <p role="alert" className="text-sm text-danger">
                  {error}
                </p>
              ) : null}
            </div>
            <Button type="submit" disabled={!file || uploading}>
              <FileUp aria-hidden="true" />
              {uploading ? t('upload.uploading') : t('upload.button')}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="text-lg font-semibold">{t('history.title')}</h2>
        </CardHeader>
        <CardContent>
          {failed ? (
            <ErrorState title={tApp('loadError')} onRetry={load} />
          ) : !history ? (
            <Skeleton className="h-40 w-full" />
          ) : history.length === 0 ? (
            <EmptyState title={t('history.empty')} />
          ) : (
            <Table>
              <TableCaption className="sr-only">{t('history.caption')}</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('history.file')}</TableHead>
                  <TableHead>{t('history.date')}</TableHead>
                  <TableHead>{t('history.status')}</TableHead>
                  <TableHead className="text-end">{t('history.products')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell>
                      <Link
                        className="font-medium underline-offset-4 hover:underline"
                        href={`/catalog/import/${v.id}`}
                      >
                        {v.fileName ?? t('history.unnamed')}
                      </Link>
                      {v.fileKind ? (
                        <span className="ms-2 text-xs uppercase text-muted-foreground">
                          {v.fileKind}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {format.dateTime(new Date(v.createdAt), {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </TableCell>
                    <TableCell>
                      <ImportStatusBadge status={v.status} />
                    </TableCell>
                    <TableCell className="text-end text-sm">
                      {v.status === 'ready'
                        ? `${t('diff.summary', v.counts)} · ${t('summary', v.counts)}`
                        : v.status === 'failed' && v.failureReason
                          ? t(`failure.${v.failureReason}`)
                          : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function CatalogImportPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <ManufacturerGate>
          <ImportHome />
        </ManufacturerGate>
      </main>
    </>
  );
}
