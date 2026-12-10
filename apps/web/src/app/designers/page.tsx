'use client';

import {
  APPROVAL_MODES,
  LINK_REQUIREMENTS,
  REJECTION_REASONS,
  type ApprovalMode,
  type EvidenceItem,
  type LinkRequirements,
  type RejectionReason,
} from '@gocattalog/domain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
  useToast,
} from '@gocattalog/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { RoleGate } from '@/components/role-gate';
import { formatDate, linkErrorKey, STATUS_VARIANT } from '@/lib/links';
import { api, openEvidence } from '@/lib/trpc';

type Inbox = Awaited<ReturnType<typeof api.designerLinks.inbox.query>>;
type Item = Inbox['items'][number];
type Detail = Awaited<ReturnType<typeof api.designerLinks.detail.query>>;
const FILTERS = ['pending', 'approved', 'rejected', 'definitively_rejected', 'all'] as const;
type Filter = (typeof FILTERS)[number];
const textareaClass =
  'min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm';

/** Una pieza de evidencia en una línea, con enlace al documento si lo hay. */
function EvidenceLine({ item }: { item: EvidenceItem }) {
  const t = useTranslations('links');
  const label = t(`evidenceType.${item.type}`);
  if ('url' in item) {
    return (
      <li>
        {label}:{' '}
        <a href={item.url} target="_blank" rel="noopener noreferrer nofollow" className="underline">
          {item.url}
        </a>
      </li>
    );
  }
  const fileId = item.fileId;
  return (
    <li>
      {label}
      {'organization' in item ? ` ${item.organization}` : ''}
      {item.reference ? ` · ${item.reference}` : ''}
      {fileId ? (
        <>
          {' · '}
          <button type="button" className="underline" onClick={() => void openEvidence(fileId)}>
            {t('panel.openFile')}
          </button>
        </>
      ) : null}
    </li>
  );
}

function DetailDialog({ linkId, onClose }: { linkId: string; onClose: () => void }) {
  const t = useTranslations('links');
  const locale = useLocale();
  const [detail, setDetail] = useState<Detail | null>(null);
  useEffect(() => {
    void api.designerLinks.detail.query({ linkId }).then(setDetail);
  }, [linkId]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('panel.details')}</DialogTitle>
          <DialogDescription>{detail?.link.email}</DialogDescription>
        </DialogHeader>
        {!detail ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <div className="grid max-h-[60vh] gap-4 overflow-auto text-sm">
            {detail.requests.map((r) => (
              <section key={r.id} className="grid gap-1 rounded-md border p-3">
                <h3 className="font-medium">
                  {r.attemptNo === 0
                    ? t('panel.invitationAttempt')
                    : t('panel.attemptN', { n: r.attemptNo })}{' '}
                  · {formatDate(r.submittedAt, locale)}
                </h3>
                <p>
                  {r.profile.fullName} · {r.profile.company} ·{' '}
                  {t(`practice.${r.profile.practiceType}`)}
                  {r.profile.website ? ` · ${r.profile.website}` : ''}
                </p>
                {r.evidence.length === 0 ? (
                  <p className="text-muted-foreground">{t('panel.noEvidence')}</p>
                ) : (
                  <ul className="list-disc pl-5">
                    {r.evidence.map((e, i) => (
                      <EvidenceLine key={i} item={e} />
                    ))}
                  </ul>
                )}
                {r.evaluation.reasons.length > 0 ? (
                  <p className="text-muted-foreground">
                    {t('panel.whyManual')}:{' '}
                    {r.evaluation.reasons.map((x) => t(`review.${x}`)).join(', ')}
                  </p>
                ) : null}
              </section>
            ))}
            <section className="grid gap-1">
              <h3 className="font-medium">{t('panel.timeline')}</h3>
              <ol className="grid gap-1">
                {detail.events.map((e) => (
                  <li key={e.id} className="flex flex-wrap gap-2">
                    <span className="text-muted-foreground">{formatDate(e.createdAt, locale)}</span>
                    <span>{t(`panel.action.${e.action}`)}</span>
                    <span className="text-muted-foreground">
                      {t(`panel.actor.${e.actorKind}`)}
                      {e.actorEmail ? ` (${e.actorEmail})` : ''}
                    </span>
                    {e.reasonCodes.length > 0 ? (
                      <span>· {e.reasonCodes.map((c) => t(`reason.${c}`)).join(', ')}</span>
                    ) : null}
                  </li>
                ))}
              </ol>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({
  item,
  definitive,
  onClose,
  onDone,
}: {
  item: Item;
  definitive: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('links');
  const toast = useToast();
  const [reasons, setReasons] = useState<RejectionReason[]>([]);
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = item.fullName ?? item.email;
  const valid = definitive
    ? note.trim().length >= 10 && confirm
    : reasons.length > 0 && (!reasons.includes('other') || note.trim().length > 0);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (definitive) {
        await api.designerLinks.rejectDefinitively.mutate({
          linkId: item.id,
          fraudDescription: note.trim(),
          confirm: true,
        });
      } else {
        await api.designerLinks.reject.mutate({
          linkId: item.id,
          reasons,
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      }
      toast.toast({ title: t('panel.rejectedToast'), variant: 'success' });
      onDone();
    } catch (e) {
      setError(linkErrorKey(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {definitive ? t('panel.definitiveTitle') : t('panel.rejectTitle', { name })}
          </DialogTitle>
          <DialogDescription>
            {definitive ? t('panel.definitiveWarning') : t('panel.rejectHint')}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          {definitive ? null : (
            <fieldset className="grid gap-1">
              <legend className="mb-1 font-medium">{t('panel.reasonsLabel')}</legend>
              {REJECTION_REASONS.map((r) => (
                <label key={r} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={reasons.includes(r)}
                    onChange={(e) => {
                      setReasons((cur) =>
                        e.target.checked ? [...cur, r] : cur.filter((x) => x !== r),
                      );
                    }}
                  />
                  {t(`reason.${r}`)}
                </label>
              ))}
            </fieldset>
          )}
          <Field
            label={definitive ? t('panel.fraudDescription') : t('panel.note')}
            hint={definitive ? undefined : t('panel.noteRequired')}
          >
            {(ids) => (
              <textarea
                {...ids}
                className={textareaClass}
                maxLength={1000}
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                }}
              />
            )}
          </Field>
          {definitive ? (
            <label className="flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={confirm}
                aria-label={t('panel.definitiveCheck')}
                onChange={(e) => {
                  setConfirm(e.target.checked);
                }}
              />
              {t('panel.definitiveCheck')}
            </label>
          ) : null}
          {error ? (
            <p role="alert" className="text-danger">
              {t(`error.${error}`)}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('panel.cancel')}
          </Button>
          <Button
            variant={definitive ? 'destructive' : 'primary'}
            disabled={!valid || busy}
            onClick={() => void submit()}
          >
            {definitive ? t('panel.confirmDefinitive') : t('panel.confirmReject')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SettingsCard() {
  const t = useTranslations('links');
  const toast = useToast();
  const [mode, setMode] = useState<ApprovalMode | null>(null);
  const [reqs, setReqs] = useState<LinkRequirements | null>(null);
  useEffect(() => {
    void api.designerLinks.settings.query().then((s) => {
      setMode(s.approvalPolicy);
      setReqs(s.linkRequirements);
    });
  }, []);
  if (!mode || !reqs) return <Skeleton className="h-40 w-full" />;
  return (
    <Card>
      <CardHeader>
        <h2 className="text-base font-semibold">{t('panel.settingsTitle')}</h2>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label={t('panel.requirementsLabel')} hint={t(`requirementsHint.${reqs}`)}>
          {(ids) => (
            <Select
              value={reqs}
              onValueChange={(v) => {
                setReqs(v as LinkRequirements);
              }}
            >
              <SelectTrigger {...ids}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LINK_REQUIREMENTS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {t(`requirements.${r}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label={t('panel.approvalLabel')} hint={t(`approvalModeHint.${mode}`)}>
          {(ids) => (
            <Select
              value={mode}
              onValueChange={(v) => {
                setMode(v as ApprovalMode);
              }}
            >
              <SelectTrigger {...ids}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {APPROVAL_MODES.map((m) => (
                  <SelectItem key={m} value={m}>
                    {t(`approvalMode.${m}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Button
          size="sm"
          className="justify-self-start"
          onClick={() => {
            void api.designerLinks.updateSettings
              .mutate({ approvalPolicy: mode, linkRequirements: reqs })
              .then(() => {
                toast.toast({ title: t('panel.saved'), variant: 'success' });
              });
          }}
        >
          {t('panel.save')}
        </Button>
      </CardContent>
    </Card>
  );
}

function InviteCard() {
  const t = useTranslations('links');
  const [email, setEmail] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const invite = async (withEmail: boolean) => {
    const res = await api.designerLinks.invite.mutate(withEmail ? { email } : {});
    setUrl(res.url);
    setSent(withEmail ? email : null);
    if (withEmail) setEmail('');
  };
  return (
    <Card>
      <CardHeader>
        <h2 className="text-base font-semibold">{t('panel.inviteTitle')}</h2>
        <CardDescription>{t('panel.inviteHint')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap gap-2">
          <Input
            type="email"
            className="min-w-60 flex-1"
            aria-label={t('panel.inviteEmail')}
            placeholder={t('panel.inviteEmail')}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
            }}
          />
          <Button size="sm" disabled={!email.includes('@')} onClick={() => void invite(true)}>
            {t('panel.sendInvite')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void invite(false)}>
            {t('panel.createLink')}
          </Button>
        </div>
        {sent ? <p className="text-sm">{t('panel.inviteSent', { email: sent })}</p> : null}
        {url ? (
          <p className="text-sm">
            {t('panel.linkReady')} <code className="break-all rounded bg-muted px-1">{url}</code>
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function DesignersBody() {
  const t = useTranslations('links');
  const locale = useLocale();
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>('pending');
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<{ item: Item; definitive: boolean } | null>(null);

  const load = useCallback(async () => {
    setInbox(await api.designerLinks.inbox.query({ status: filter }));
  }, [filter]);
  useEffect(() => {
    void load();
  }, [load]);

  const approve = async (item: Item) => {
    try {
      await api.designerLinks.approve.mutate({ linkId: item.id });
      toast.toast({ title: t('panel.approvedToast'), variant: 'success' });
    } catch (e) {
      toast.toast({ title: t(`error.${linkErrorKey(e)}`), variant: 'error' });
    }
    await load();
  };

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <h1 className="text-base leading-tight font-semibold">{t('panel.title')}</h1>
          <CardDescription>{t('panel.description')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <Tabs
            value={filter}
            onValueChange={(v) => {
              setFilter(v as Filter);
            }}
          >
            <TabsList>
              {FILTERS.map((f) => (
                <TabsTrigger key={f} value={f}>
                  {t(`status.${f}`)}
                  {f !== 'all' && inbox?.counts[f] ? ` (${String(inbox.counts[f])})` : ''}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {inbox === null ? (
            <Skeleton className="h-40 w-full" />
          ) : inbox.items.length === 0 ? (
            <EmptyState title={t('panel.empty')} />
          ) : (
            <ul className="grid gap-3">
              {inbox.items.map((item) => (
                <li
                  key={item.id}
                  className="grid gap-2 rounded-md border p-3 text-sm"
                  data-testid="link-request"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{item.fullName ?? item.email}</span>
                    <Badge variant={STATUS_VARIANT[item.status]}>
                      {t(`status.${item.status}`)}
                    </Badge>
                    <Badge variant={item.corporateDomain ? 'info' : 'warning'}>
                      {item.corporateDomain ? t('panel.corporate') : t('panel.generic')}
                    </Badge>
                    {item.source === 'invitation' ? (
                      <Badge variant="muted">{t('panel.invited')}</Badge>
                    ) : (
                      <Badge variant="muted">{t('panel.attempts', { n: item.attempts })}</Badge>
                    )}
                    {item.overdue ? <Badge variant="danger">{t('panel.overdue')}</Badge> : null}
                    {item.status === 'pending' && !item.overdue && item.reviewDueAt ? (
                      <span className="text-xs text-muted-foreground">
                        {t('panel.dueBy', { date: formatDate(item.reviewDueAt, locale) })}
                      </span>
                    ) : null}
                  </div>
                  <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[8rem_1fr]">
                    <dt className="text-muted-foreground">{t('panel.email')}</dt>
                    <dd>{item.email}</dd>
                    <dt className="text-muted-foreground">{t('panel.emailDomain')}</dt>
                    <dd>{item.emailDomain}</dd>
                    <dt className="text-muted-foreground">{t('panel.company')}</dt>
                    <dd>{item.company ?? '—'}</dd>
                    <dt className="text-muted-foreground">{t('panel.website')}</dt>
                    <dd>{item.website ?? '—'}</dd>
                    <dt className="text-muted-foreground">{t('panel.practice')}</dt>
                    <dd>{item.practiceType ? t(`practice.${item.practiceType}`) : '—'}</dd>
                    <dt className="text-muted-foreground">{t('panel.evidence')}</dt>
                    <dd>
                      {item.evidence.length === 0 ? (
                        t('panel.noEvidence')
                      ) : (
                        <ul className="list-disc pl-5">
                          {item.evidence.map((e, i) => (
                            <EvidenceLine key={i} item={e} />
                          ))}
                        </ul>
                      )}
                    </dd>
                    {item.evaluation && item.evaluation.reasons.length > 0 ? (
                      <>
                        <dt className="text-muted-foreground">{t('panel.whyManual')}</dt>
                        <dd>{item.evaluation.reasons.map((r) => t(`review.${r}`)).join(', ')}</dd>
                      </>
                    ) : null}
                  </dl>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setDetail(item.id);
                      }}
                    >
                      {t('panel.details')}
                    </Button>
                    {item.status === 'pending' ? (
                      <>
                        <Button size="sm" onClick={() => void approve(item)}>
                          {t('panel.approve')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setRejecting({ item, definitive: false });
                          }}
                        >
                          {t('panel.reject')}
                        </Button>
                      </>
                    ) : null}
                    {item.status === 'pending' || item.status === 'rejected' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger"
                        onClick={() => {
                          setRejecting({ item, definitive: true });
                        }}
                      >
                        {t('panel.definitive')}
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <SettingsCard />
      <InviteCard />
      {detail ? (
        <DetailDialog
          linkId={detail}
          onClose={() => {
            setDetail(null);
          }}
        />
      ) : null}
      {rejecting ? (
        <RejectDialog
          item={rejecting.item}
          definitive={rejecting.definitive}
          onClose={() => {
            setRejecting(null);
          }}
          onDone={() => {
            setRejecting(null);
            void load();
          }}
        />
      ) : null}
    </div>
  );
}

export default function DesignersPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <RoleGate roles={['manufacturer', 'dealer']} deniedKey="notTenantMember">
          <DesignersBody />
        </RoleGate>
      </main>
    </>
  );
}
