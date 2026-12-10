'use client';

import { REJECTION_FIXES, type EvidenceItem, type LinkProfile } from '@gocattalog/domain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  EmptyState,
  Input,
  Skeleton,
} from '@gocattalog/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { LinkRequestForm } from '@/components/link-request-form';
import { RoleGate } from '@/components/role-gate';
import { formatDate, linkErrorKey, STATUS_VARIANT } from '@/lib/links';
import { api } from '@/lib/trpc';

type Mine = Awaited<ReturnType<typeof api.designerLinks.mine.query>>;
type Directory = Awaited<ReturnType<typeof api.designerLinks.directory.query>>;
type Requirements = Awaited<ReturnType<typeof api.designerLinks.requirements.query>>;

/** Motivos de rechazo + texto libre, tal como los ve el diseñador. */
function RejectionReason({ codes, note }: { codes: string[]; note: string | null }) {
  const t = useTranslations('links');
  if (codes.length === 0 && !note) return null;
  return (
    <div className="rounded-md bg-muted p-3 text-sm">
      <p className="font-medium">{t('mine.reasonLabel')}</p>
      {codes.length > 0 ? (
        <ul className="list-disc pl-5">
          {codes.map((c) => (
            <li key={c}>{t(`reason.${c}`)}</li>
          ))}
        </ul>
      ) : null}
      {note ? <p className="mt-1 whitespace-pre-wrap">{note}</p> : null}
    </div>
  );
}

function RequestPanel({ tenantId, onDone }: { tenantId: string; onDone: () => void }) {
  const t = useTranslations('links');
  const locale = useLocale();
  const [req, setReq] = useState<Requirements | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<'approved' | 'pending' | null>(null);

  useEffect(() => {
    void api.designerLinks.requirements.query({ tenantId }).then(setReq);
  }, [tenantId]);

  if (!req) return <Skeleton className="h-96 w-full" />;
  const name = req.tenant.name;
  const fixes = [
    ...new Set(
      (req.link?.rejectionCodes ?? []).flatMap((c) =>
        c in REJECTION_FIXES ? REJECTION_FIXES[c as keyof typeof REJECTION_FIXES] : [],
      ),
    ),
  ];

  const submit = async (data: { profile: LinkProfile; evidence: EvidenceItem[] }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.designerLinks.request.mutate({ tenantId, ...data });
      setResult(res.status === 'approved' ? 'approved' : 'pending');
      onDone();
    } catch (e) {
      setError(linkErrorKey(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <h2 className="text-base font-semibold">{t('form.title', { name })}</h2>
      </CardHeader>
      <CardContent className="grid gap-5">
        {result ? (
          <p role="status" className="rounded-md bg-muted p-3 text-sm font-medium">
            {result === 'approved'
              ? t('form.resultApproved', { name })
              : t('form.resultPending', { name })}
          </p>
        ) : (
          <>
            <section className="grid gap-2 rounded-md border p-3 text-sm">
              <h3 className="font-semibold">{t('form.requirementsTitle', { name })}</h3>
              <p>
                <Badge variant="outline">{t(`requirements.${req.tenant.linkRequirements}`)}</Badge>{' '}
                {t(`requirementsHint.${req.tenant.linkRequirements}`)}
              </p>
              <h3 className="font-semibold">{t('form.approvalTitle')}</h3>
              <p>{t(`approvalModeHint.${req.tenant.approvalPolicy}`)}</p>
              <p className={req.corporateDomain ? 'text-success' : 'text-warning-foreground'}>
                {req.corporateDomain
                  ? t('form.corporate', { domain: req.emailDomain })
                  : t('form.generic', { domain: req.emailDomain })}
              </p>
            </section>
            {req.link?.status === 'rejected' ? (
              <>
                <RejectionReason codes={req.link.rejectionCodes} note={req.link.rejectionReason} />
                {fixes.length > 0 ? (
                  <p className="text-sm font-medium">
                    {t('form.correctionNeeded', {
                      fields: fixes
                        .map((f) =>
                          f === 'evidence' ? t('form.fixEvidence') : t('form.fixProfile'),
                        )
                        .join(' · '),
                    })}
                  </p>
                ) : null}
              </>
            ) : null}
            {req.eligibility.allowed ? (
              <LinkRequestForm
                initialProfile={req.lastRequest?.profile ?? req.profile}
                initialEvidence={req.lastRequest?.evidence ?? null}
                submitLabel={req.link ? t('mine.reRequest') : t('form.submit')}
                busy={busy}
                onSubmit={(data) => void submit(data)}
              />
            ) : (
              <p role="alert" className="text-sm text-danger">
                {t(req.eligibility.block ? `error.LINK_${req.eligibility.block}` : 'error.generic')}
                {req.eligibility.availableAt
                  ? ` ${t('mine.availableAt', { date: formatDate(req.eligibility.availableAt, locale) })}`
                  : ''}
              </p>
            )}
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {t(`error.${error}`)}
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function LinksBody() {
  const t = useTranslations('links');
  const locale = useLocale();
  const [mine, setMine] = useState<Mine | null>(null);
  const [dir, setDir] = useState<Directory | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async () => {
    setMine(await api.designerLinks.mine.query());
  }, []);

  useEffect(() => {
    void load();
    setSelected(new URLSearchParams(window.location.search).get('tenant'));
  }, [load]);

  useEffect(() => {
    const handle = setTimeout(() => {
      void api.designerLinks.directory.query(query ? { query } : {}).then(setDir);
    }, 250);
    return () => {
      clearTimeout(handle);
    };
  }, [query, mine]);

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <h1 className="text-base leading-tight font-semibold">{t('mine.title')}</h1>
          <CardDescription>{t('mine.description')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {mine === null ? (
            <Skeleton className="h-24 w-full" />
          ) : mine.length === 0 ? (
            <EmptyState title={t('mine.empty')} />
          ) : (
            mine.map((link) => (
              <div key={link.id} className="grid gap-2 rounded-md border p-3" data-testid="my-link">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{link.tenantName}</span>
                  <Badge variant="muted">{t(`kind.${link.kind}`)}</Badge>
                  <Badge variant={STATUS_VARIANT[link.status]}>{t(`status.${link.status}`)}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {t('mine.attempts', { used: link.attempts, max: 2 })}
                  </span>
                </div>
                {link.status === 'pending' ? (
                  <p className="text-sm text-muted-foreground">{t('mine.pendingNote')}</p>
                ) : null}
                {link.status === 'approved' ? (
                  <p className="text-sm text-muted-foreground">{t('mine.approvedNote')}</p>
                ) : null}
                {link.status === 'rejected' || link.status === 'definitively_rejected' ? (
                  <RejectionReason codes={link.rejectionCodes} note={link.rejectionReason} />
                ) : null}
                {link.status === 'rejected' ? (
                  link.eligibility.allowed ? (
                    <Button
                      size="sm"
                      className="justify-self-start"
                      onClick={() => {
                        setSelected(link.tenantId);
                      }}
                    >
                      {t('mine.reRequest')}
                    </Button>
                  ) : (
                    <p className="text-sm text-danger">
                      {t(
                        link.eligibility.block
                          ? `error.LINK_${link.eligibility.block}`
                          : 'error.generic',
                      )}
                      {link.eligibility.availableAt
                        ? ` ${t('mine.availableAt', { date: formatDate(link.eligibility.availableAt, locale) })}`
                        : ''}
                    </p>
                  )
                ) : null}
                {link.status === 'definitively_rejected' ? (
                  <p className="text-sm text-danger">{t('error.LINK_DEFINITIVELY_REJECTED')}</p>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {selected ? (
        <RequestPanel key={selected} tenantId={selected} onDone={() => void load()} />
      ) : null}

      <Card>
        <CardHeader>
          <h2 className="text-base font-semibold">{t('mine.find')}</h2>
        </CardHeader>
        <CardContent className="grid gap-3">
          <Input
            type="search"
            aria-label={t('mine.find')}
            placeholder={t('mine.searchPlaceholder')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
          />
          {dir === null ? (
            <Skeleton className="h-24 w-full" />
          ) : dir.length === 0 ? (
            <EmptyState title={t('mine.noResults')} />
          ) : (
            <ul className="grid gap-2">
              {dir.map((tenant) => (
                <li
                  key={tenant.id}
                  className="flex flex-wrap items-center gap-2 rounded-md border p-3"
                >
                  <span className="font-medium">{tenant.name}</span>
                  <Badge variant="muted">{t(`kind.${tenant.kind}`)}</Badge>
                  <Badge variant="outline">{t(`requirements.${tenant.linkRequirements}`)}</Badge>
                  {tenant.linkStatus ? (
                    <Badge variant={STATUS_VARIANT[tenant.linkStatus]}>
                      {t(`status.${tenant.linkStatus}`)}
                    </Badge>
                  ) : (
                    <Button
                      size="sm"
                      className="ml-auto"
                      onClick={() => {
                        setSelected(tenant.id);
                      }}
                    >
                      {t('mine.request')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function LinksPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <RoleGate roles={['designer']} deniedKey="notDesigner">
          <LinksBody />
        </RoleGate>
      </main>
    </>
  );
}
