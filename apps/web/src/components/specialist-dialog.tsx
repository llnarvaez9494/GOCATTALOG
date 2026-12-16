'use client';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  inputClassName,
  Label,
} from '@gocattalog/ui';
import { SPECIALIST_MESSAGE_MAX, SPECIALIST_MESSAGE_MIN } from '@gocattalog/domain';
import { MessageCircleQuestion } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { api, trpcErrorOf } from '@/lib/trpc';

export type SpecialistContextView =
  | { kind: 'product'; productId: string; name: string; sku: string; category: string }
  | { kind: 'quote'; quoteId: string; manufacturer: string; items: number; total: string };

type ErrorKey = 'tooShort' | 'rateLimited' | 'notFound' | 'generic';

/**
 * "Hablar con un especialista" (Prompt 22): modal con el contexto (producto o cotización),
 * el mensaje (10–1000 caracteres) y "Enviar consulta". El servidor revalida todo y limita a
 * 10 consultas por hora.
 */
export function SpecialistButton({
  context,
  size = 'sm',
}: {
  context: SpecialistContextView;
  size?: 'sm' | 'md';
}) {
  const t = useTranslations('specialist');
  const messageId = useId();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [sent, setSent] = useState(false);
  const length = message.trim().length;
  const valid = length >= SPECIALIST_MESSAGE_MIN && length <= SPECIALIST_MESSAGE_MAX;

  const submit = () => {
    if (busy) return;
    if (!valid) {
      setError('tooShort');
      return;
    }
    setBusy(true);
    setError(null);
    api.specialist.create
      .mutate({
        context:
          context.kind === 'product'
            ? { kind: 'product', productId: context.productId }
            : { kind: 'quote', quoteId: context.quoteId },
        message: message.trim(),
      })
      .then(() => {
        setSent(true);
        setMessage('');
      })
      .catch((e: unknown) => {
        const { code } = trpcErrorOf(e);
        setError(
          code === 'TOO_MANY_REQUESTS'
            ? 'rateLimited'
            : code === 'NOT_FOUND'
              ? 'notFound'
              : code === 'BAD_REQUEST'
                ? 'tooShort'
                : 'generic',
        );
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size={size}
        onClick={() => {
          setOpen(true);
          setSent(false);
          setError(null);
        }}
        data-testid="specialist-button"
      >
        <MessageCircleQuestion aria-hidden="true" />
        {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent data-testid="specialist-dialog">
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
            <DialogDescription>{t('description')}</DialogDescription>
          </DialogHeader>
          <dl
            className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border bg-muted/40 p-3 text-sm"
            data-testid="specialist-context"
          >
            {context.kind === 'product' ? (
              <>
                <dt className="text-muted-foreground">{t('contextProduct')}</dt>
                <dd className="font-medium">{context.name}</dd>
                <dt className="text-muted-foreground">{t('contextSku')}</dt>
                <dd>{context.sku}</dd>
                <dt className="text-muted-foreground">{t('contextCategory')}</dt>
                <dd>{context.category}</dd>
              </>
            ) : (
              <>
                <dt className="text-muted-foreground">{t('contextQuote')}</dt>
                <dd className="font-medium">{context.manufacturer}</dd>
                <dt className="sr-only">{t('contextQuote')}</dt>
                <dd className="col-start-2">
                  {t('contextQuoteSummary', { count: context.items, total: context.total })}
                </dd>
              </>
            )}
          </dl>
          {sent ? (
            <p
              className="text-sm text-success-foreground"
              role="status"
              data-testid="specialist-sent"
            >
              {t('sent')}
            </p>
          ) : (
            <div className="grid gap-1">
              <Label htmlFor={messageId}>{t('message')}</Label>
              <textarea
                id={messageId}
                className={`${inputClassName} min-h-28 py-2`}
                value={message}
                maxLength={SPECIALIST_MESSAGE_MAX}
                placeholder={t('placeholder')}
                onChange={(e) => {
                  setMessage(e.target.value);
                }}
                aria-invalid={error === 'tooShort'}
                data-testid="specialist-message"
              />
              <span className="text-right text-xs text-muted-foreground" aria-live="polite">
                {t('counter', { count: length })}
              </span>
            </div>
          )}
          {error ? (
            <p
              className="text-sm text-danger-foreground"
              role="alert"
              data-testid="specialist-error"
            >
              {t(`errors.${error}`)}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOpen(false);
              }}
            >
              {sent ? t('close') : t('cancel')}
            </Button>
            {sent ? null : (
              <Button type="button" onClick={submit} disabled={busy} data-testid="specialist-send">
                {busy ? t('sending') : t('send')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
