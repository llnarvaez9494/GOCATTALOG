'use client';

import type {
  Anomaly,
  CertificationCode,
  CertificationStatusCode,
  DiffSummary,
  FieldChange,
  ImportScope,
} from '@gocattalog/domain';
import {
  Badge,
  Button,
  CertificationBadge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gocattalog/ui';
import { AlertTriangle, ArrowRight, CircleAlert, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import type { api } from '@/lib/trpc';

type Inbox = Awaited<ReturnType<typeof api.catalogImport.get.query>>;
export type DiffItem = Inbox['items'][number];
export type DiffTab = 'new' | 'modified' | 'discontinued' | 'unchanged';

/* ───────── Resumen de cambios ───────── */

export function ChangeSummary({
  summary,
  scope,
  active,
  onSelect,
}: {
  summary: DiffSummary;
  scope: ImportScope;
  active: DiffTab;
  onSelect: (tab: DiffTab) => void;
}) {
  const t = useTranslations('catalogImport');
  const tiles: { tab: DiffTab; count: number }[] = [
    { tab: 'new', count: summary.new },
    { tab: 'modified', count: summary.modified },
    { tab: 'discontinued', count: summary.discontinued },
    { tab: 'unchanged', count: summary.unchanged },
  ];
  return (
    <section aria-labelledby="change-summary" className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="change-summary" className="text-lg font-semibold">
          {summary.changes === 0
            ? t('diff.noChanges')
            : t('diff.summary', {
                new: summary.new,
                modified: summary.modified,
                discontinued: summary.discontinued,
              })}
        </h2>
        {summary.critical > 0 ? (
          <Badge variant="danger">
            <CircleAlert className="size-3" aria-hidden="true" />
            {t('diff.criticalCount', { count: summary.critical })}
          </Badge>
        ) : null}
        {summary.warning > 0 ? (
          <Badge variant="warning">
            <AlertTriangle className="size-3" aria-hidden="true" />
            {t('diff.warningCount', { count: summary.warning })}
          </Badge>
        ) : null}
        <Badge variant={scope === 'full' ? 'info' : 'muted'}>
          {scope === 'full' ? t('scope.badgeFull') : t('scope.badgePartial')}
        </Badge>
      </div>
      {summary.changes === 0 ? (
        <p className="text-sm text-muted-foreground">{t('diff.noChangesHint')}</p>
      ) : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map(({ tab, count }) => (
          <button
            key={tab}
            type="button"
            aria-pressed={active === tab}
            onClick={() => {
              onSelect(tab);
            }}
            className="grid gap-0.5 rounded-lg border border-border p-3 text-start transition-colors hover:bg-muted aria-pressed:border-primary aria-pressed:bg-muted"
          >
            <span className="text-2xl font-semibold tabular-nums">{count}</span>
            <span className="text-sm text-muted-foreground">{t(`diff.tabs.${tab}`)}</span>
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t('diff.comparedNote')}</p>
    </section>
  );
}

/* ───────── Valores y anomalías ───────── */

function Certs({
  codes,
  tone,
  statuses,
}: {
  codes: string[];
  tone?: 'added' | 'removed';
  /** Estado vigente de cada certificación (las nuevas entran "en trámite"). */
  statuses?: ReadonlyMap<string, CertificationStatusCode>;
}) {
  if (codes.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {codes.map((c) => (
        <CertificationBadge
          key={c}
          code={c as CertificationCode}
          status={statuses?.get(c) ?? 'pending'}
          className={
            tone === 'removed'
              ? 'line-through ring-2 ring-danger'
              : tone === 'added'
                ? 'ring-2 ring-success'
                : undefined
          }
        />
      ))}
    </span>
  );
}

function Value({
  change,
  side,
  currency,
  statuses,
}: {
  change: FieldChange;
  side: 'before' | 'after';
  currency: string;
  statuses?: ReadonlyMap<string, CertificationStatusCode>;
}) {
  const t = useTranslations('catalogImport.diff');
  const tAll = useTranslations();
  const v = change[side];
  if (v === null) return <span className="text-muted-foreground">{t('none')}</span>;
  switch (change.field) {
    case 'base_price':
      return (
        <span className="tabular-nums">
          {Number(v).toLocaleString(undefined, { minimumFractionDigits: 2 })} {currency}
        </span>
      );
    case 'lead_time_weeks':
      return <>{t('weeks', { count: Number(v) })}</>;
    case 'office_category':
      return (
        <>
          {tAll.has(`officeCategory.${String(v)}`)
            ? tAll(`officeCategory.${String(v)}`)
            : String(v)}
        </>
      );
    case 'status':
      return (
        <>{t.has(`productStatus.${String(v)}`) ? t(`productStatus.${String(v)}`) : String(v)}</>
      );
    case 'certifications': {
      const list = Array.isArray(v) ? v : [];
      if (side === 'before') {
        const removed = change.removed ?? [];
        return (
          <span className="flex flex-wrap gap-1">
            <Certs codes={list.filter((c) => !removed.includes(c))} statuses={statuses} />
            {removed.length > 0 ? (
              <Certs codes={removed} tone="removed" statuses={statuses} />
            ) : null}
          </span>
        );
      }
      const added = change.added ?? [];
      return (
        <span className="flex flex-wrap gap-1">
          <Certs codes={list.filter((c) => !added.includes(c))} statuses={statuses} />
          {added.length > 0 ? <Certs codes={added} tone="added" /> : null}
        </span>
      );
    }
    default:
      return <>{String(v)}</>;
  }
}

export function AnomalyBadges({ anomalies }: { anomalies: Anomaly[] }) {
  const t = useTranslations('catalogImport');
  const tAll = useTranslations();
  if (anomalies.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1">
      {anomalies.map((a, i) => {
        const detail = { ...a.detail };
        if (typeof detail.standard === 'string' && tAll.has(`certification.${detail.standard}`)) {
          detail.standard = tAll(`certification.${detail.standard}`);
        }
        return (
          <li key={`${a.rule}-${String(i)}`}>
            <Badge variant={a.severity === 'critical' ? 'danger' : 'warning'}>
              {a.severity === 'critical' ? (
                <CircleAlert className="size-3" aria-hidden="true" />
              ) : (
                <AlertTriangle className="size-3" aria-hidden="true" />
              )}
              {t(`severity.${a.severity}`)}: {t(`anomaly.${a.rule}`, detail)}
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

function ItemState({ item }: { item: DiffItem }) {
  const t = useTranslations('catalogImport');
  return (
    <div className="grid gap-1 text-sm">
      {item.revertedAt ? (
        <Badge variant="muted" className="w-fit">
          <Undo2 className="size-3" aria-hidden="true" />
          {t('diff.reverted')}
        </Badge>
      ) : item.status === 'approved' ? (
        <Badge variant="success" className="w-fit">
          {t('diff.applied')}
        </Badge>
      ) : (
        <span>{t(`itemStatus.${item.status}`)}</span>
      )}
      {item.stale ? (
        <Badge variant="warning" className="w-fit">
          {t('diff.stale')}
        </Badge>
      ) : null}
      {item.error && item.status === 'pending' ? (
        <span role="status" className="text-xs text-danger">
          {t.has(`outcome.${item.error}`) ? t(`outcome.${item.error}`) : item.error}
        </span>
      ) : null}
      {item.productId && item.status !== 'rejected' ? (
        <Link className="text-xs underline" href={`/catalog/${item.productId}`}>
          {t('actions.viewProduct')}
        </Link>
      ) : null}
    </div>
  );
}

function SelectCell({
  item,
  selected,
  onSelect,
}: {
  item: DiffItem;
  selected: boolean;
  onSelect: (on: boolean) => void;
}) {
  const t = useTranslations('catalogImport');
  const label = item.data.identification.sku ?? String(item.sort + 1);
  return (
    <TableCell className="w-10">
      <input
        type="checkbox"
        aria-label={t('actions.selectRow', { name: label })}
        checked={selected}
        disabled={item.status !== 'pending'}
        onChange={(e) => {
          onSelect(e.target.checked);
        }}
      />
    </TableCell>
  );
}

interface RowsProps {
  items: DiffItem[];
  selected: ReadonlySet<string>;
  onSelect: (id: string, on: boolean) => void;
  onSelectAll: (ids: string[], on: boolean) => void;
}

function SelectAllHead({ items, selected, onSelectAll }: Omit<RowsProps, 'onSelect'>) {
  const t = useTranslations('catalogImport');
  const pending = items.filter((i) => i.status === 'pending').map((i) => i.id);
  return (
    <TableHead className="w-10">
      <input
        type="checkbox"
        aria-label={t('actions.selectAll')}
        checked={pending.length > 0 && pending.every((id) => selected.has(id))}
        disabled={pending.length === 0}
        onChange={(e) => {
          onSelectAll(pending, e.target.checked);
        }}
      />
    </TableHead>
  );
}

/* ───────── Modificados: vista lado a lado ───────── */

export function ModifiedTable(props: RowsProps) {
  const t = useTranslations('catalogImport');
  const { items, selected, onSelect } = props;
  if (items.length === 0)
    return <p className="py-6 text-sm text-muted-foreground">{t('diff.empty')}</p>;
  return (
    <div className="max-w-full overflow-x-auto">
      <Table className="min-w-[64rem]">
        <TableCaption className="sr-only">{t('diff.tabs.modified')}</TableCaption>
        <TableHeader>
          <TableRow>
            <SelectAllHead {...props} />
            <TableHead>{t('columns.sku')}</TableHead>
            <TableHead className="w-[55%]">
              {t('diff.change')}: {t('diff.before')} → {t('diff.after')}
            </TableHead>
            <TableHead>{t('columns.warnings')}</TableHead>
            <TableHead>{t('columns.status')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => {
            const currency = item.base?.currency ?? item.data.commercial.currency;
            const statuses = new Map(
              (item.base?.certifications ?? []).map((c) => [c.standard, c.status] as const),
            );
            return (
              <TableRow key={item.id} data-state={selected.has(item.id) ? 'selected' : undefined}>
                <SelectCell
                  item={item}
                  selected={selected.has(item.id)}
                  onSelect={(on) => {
                    onSelect(item.id, on);
                  }}
                />
                <TableCell className="align-top">
                  <div className="font-mono text-sm">{item.data.identification.sku}</div>
                  <div className="text-xs text-muted-foreground">
                    {item.base?.name ?? item.data.identification.name}
                  </div>
                </TableCell>
                <TableCell className="align-top">
                  <dl className="grid grid-cols-[minmax(7rem,auto)_1fr_auto_1fr] items-center gap-x-3 gap-y-2 text-sm">
                    {item.changes.map((c) => (
                      <div key={c.field} className="contents">
                        <dt className="text-xs font-medium text-muted-foreground">
                          {t(`diff.field.${c.field}`)}
                        </dt>
                        <dd
                          className={
                            c.field === 'certifications'
                              ? 'text-muted-foreground'
                              : 'text-muted-foreground line-through decoration-muted-foreground/60'
                          }
                        >
                          <span className="sr-only">{t('diff.before')}: </span>
                          <Value change={c} side="before" currency={currency} statuses={statuses} />
                        </dd>
                        <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
                        <dd className="font-medium">
                          <span className="sr-only">{t('diff.after')}: </span>
                          <Value change={c} side="after" currency={currency} statuses={statuses} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </TableCell>
                <TableCell className="align-top">
                  <AnomalyBadges anomalies={item.anomalies} />
                </TableCell>
                <TableCell className="align-top">
                  <ItemState item={item} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/* ───────── Descontinuados ───────── */

export function DiscontinuedTable(props: RowsProps) {
  const t = useTranslations('catalogImport');
  const tAll = useTranslations();
  const { items, selected, onSelect } = props;
  if (items.length === 0)
    return <p className="py-6 text-sm text-muted-foreground">{t('diff.empty')}</p>;
  return (
    <div className="max-w-full overflow-x-auto">
      <Table className="min-w-[56rem]">
        <TableCaption className="sr-only">{t('diff.tabs.discontinued')}</TableCaption>
        <TableHeader>
          <TableRow>
            <SelectAllHead {...props} />
            <TableHead>{t('columns.sku')}</TableHead>
            <TableHead>{t('columns.name')}</TableHead>
            <TableHead>{t('columns.category')}</TableHead>
            <TableHead>{t('columns.price')}</TableHead>
            <TableHead>{t('diff.change')}</TableHead>
            <TableHead>{t('columns.warnings')}</TableHead>
            <TableHead>{t('columns.status')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => {
            const b = item.base;
            return (
              <TableRow key={item.id} data-state={selected.has(item.id) ? 'selected' : undefined}>
                <SelectCell
                  item={item}
                  selected={selected.has(item.id)}
                  onSelect={(on) => {
                    onSelect(item.id, on);
                  }}
                />
                <TableCell className="font-mono text-sm">{b?.sku}</TableCell>
                <TableCell>{b?.name}</TableCell>
                <TableCell>
                  {b && tAll.has(`officeCategory.${b.officeCategory}`)
                    ? tAll(`officeCategory.${b.officeCategory}`)
                    : b?.officeCategory}
                </TableCell>
                <TableCell className="tabular-nums">
                  {b
                    ? `${Number(b.basePrice).toLocaleString(undefined, { minimumFractionDigits: 2 })} ${b.currency}`
                    : null}
                </TableCell>
                <TableCell>
                  {t('diff.productStatus.active')} →{' '}
                  <strong>{t('diff.productStatus.discontinued')}</strong>
                </TableCell>
                <TableCell>
                  <AnomalyBadges anomalies={item.anomalies} />
                </TableCell>
                <TableCell>
                  <ItemState item={item} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/* ───────── Sin cambios ───────── */

export function UnchangedTable({ items }: { items: DiffItem[] }) {
  const t = useTranslations('catalogImport');
  if (items.length === 0)
    return <p className="py-6 text-sm text-muted-foreground">{t('diff.empty')}</p>;
  return (
    <div className="max-w-full overflow-x-auto">
      <Table>
        <TableCaption className="sr-only">{t('diff.tabs.unchanged')}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>{t('columns.sku')}</TableHead>
            <TableHead>{t('columns.name')}</TableHead>
            <TableHead>{t('columns.price')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={item.id}>
              <TableCell className="font-mono text-sm">{item.data.identification.sku}</TableCell>
              <TableCell>{item.base?.name ?? item.data.identification.name}</TableCell>
              <TableCell className="tabular-nums">
                {item.base
                  ? `${Number(item.base.basePrice).toLocaleString(undefined, { minimumFractionDigits: 2 })} ${item.base.currency}`
                  : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/* ───────── Confirmaciones ───────── */

export function ApproveDialog({
  items,
  open,
  busy,
  onOpenChange,
  onConfirm,
}: {
  items: DiffItem[];
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (acknowledgeCritical: boolean) => void;
}) {
  const t = useTranslations('catalogImport');
  const [ack, setAck] = useState(false);
  const critical = items.filter((i) => i.anomalies.some((a) => a.severity === 'critical'));
  const count = (k: DiffTab) => items.filter((i) => i.changeKind === k).length;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setAck(false);
        onOpenChange(o);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('diff.confirmTitle', { count: items.length })}</DialogTitle>
          <DialogDescription>{t('diff.confirmDescription')}</DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          {t('diff.summary', {
            new: count('new'),
            modified: count('modified'),
            discontinued: count('discontinued'),
          })}
        </p>
        {critical.length > 0 ? (
          <div className="grid gap-2 rounded-md border border-danger p-3 text-sm">
            <ul className="grid gap-1">
              {critical.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">{i.data.identification.sku}</span>
                  <AnomalyBadges anomalies={i.anomalies.filter((a) => a.severity === 'critical')} />
                </li>
              ))}
            </ul>
            <label className="flex items-start gap-2 font-medium">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => {
                  setAck(e.target.checked);
                }}
              />
              {t('diff.criticalCheck', { count: critical.length })}
            </label>
          </div>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t('diff.cancel')}
          </Button>
          <Button
            disabled={busy || (critical.length > 0 && !ack)}
            onClick={() => {
              onConfirm(critical.length > 0 && ack);
            }}
          >
            {t('diff.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RollbackDialog({
  busy,
  onConfirm,
}: {
  busy: boolean;
  onConfirm: () => Promise<void>;
}) {
  const t = useTranslations('catalogImport.diff');
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => {
          setOpen(true);
        }}
      >
        <Undo2 aria-hidden="true" />
        {t('rollback')}
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('rollbackTitle')}</DialogTitle>
          <DialogDescription>{t('rollbackDescription')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              setOpen(false);
            }}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => {
              void onConfirm().then(() => {
                setOpen(false);
              });
            }}
          >
            {t('rollbackConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
