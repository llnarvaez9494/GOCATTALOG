'use client';

import type { EvidenceItem, LinkProfile } from '@gocattalog/domain';
import {
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  ErrorState,
  Skeleton,
} from '@gocattalog/ui';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { LinkRequestForm } from '@/components/link-request-form';
import { RoleGate } from '@/components/role-gate';
import { linkErrorKey } from '@/lib/links';
import { api } from '@/lib/trpc';

type Invitation = Awaited<ReturnType<typeof api.designerLinks.invitation.query>>;

function InviteBody({ token }: { token: string }) {
  const t = useTranslations('links');
  const [inv, setInv] = useState<Invitation | null | 'invalid'>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api.designerLinks.invitation
      .query({ token })
      .then(setInv)
      .catch(() => {
        setInv('invalid');
      });
  }, [token]);

  if (inv === null) return <Skeleton className="h-64 w-full" />;
  if (inv === 'invalid') return <ErrorState title={t('error.LINK_INVITATION_INVALID')} />;

  const submit = async (data: { profile: LinkProfile; evidence: EvidenceItem[] }) => {
    setBusy(true);
    setError(null);
    try {
      await api.designerLinks.acceptInvitation.mutate({ token, ...data });
      setDone(true);
    } catch (e) {
      setError(linkErrorKey(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <h1 className="text-base leading-tight font-semibold">
          {t('form.invitationTitle', { name: inv.tenantName })}
        </h1>
        <CardDescription>{t('form.invitationHint', { name: inv.tenantName })}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {done ? (
          <>
            <p role="status" className="rounded-md bg-muted p-3 text-sm font-medium">
              {t('form.resultPending', { name: inv.tenantName })}
            </p>
            <Link
              href="/links"
              className={buttonVariants({ size: 'sm', className: 'justify-self-start' })}
            >
              {t('form.back')}
            </Link>
          </>
        ) : (
          <LinkRequestForm
            initialProfile={null}
            initialEvidence={null}
            submitLabel={t('form.acceptInvitation')}
            busy={busy}
            onSubmit={(data) => void submit(data)}
          />
        )}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {t(`error.${error}`)}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <RoleGate roles={['designer']} deniedKey="notDesigner">
          <InviteBody token={token} />
        </RoleGate>
      </main>
    </>
  );
}
