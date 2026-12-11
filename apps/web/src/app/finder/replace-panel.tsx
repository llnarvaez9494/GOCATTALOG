'use client';

import {
  BeforeAfter,
  Button,
  buttonVariants,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Skeleton,
} from '@gocattalog/ui';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Columns2,
  RefreshCw,
  Save,
  Sparkles,
  SplitSquareHorizontal,
  Wand2,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, trpcErrorOf } from '@/lib/trpc';

import {
  ReplaceChat,
  type ChatMessage,
  type ChatNotice,
  type ReplaceChatProps,
} from './replace-chat';

export type ReplaceData = Awaited<ReturnType<typeof api.finderReplace.start.mutate>>;
type ReplaceError =
  'timeout' | 'unavailable' | 'provider' | 'rejected' | 'notInCatalog' | 'rateLimited' | 'network';

/** Cada cuánto se consulta un render en curso (p. ej. otra pestaña lo está generando). */
const POLL_MS = 2000;

export interface ReplaceProduct {
  productId: string;
  variantId: string | null;
  name: string;
}

export interface ReplacePanelProps {
  photoId: string;
  /** Foto original ("Antes"). */
  photoUrl: string;
  objectId: string;
  objectName: string;
  product: ReplaceProduct;
  onBack: () => void;
  onSaved: () => void;
}

function requestError(e: unknown): ReplaceError {
  const { code, message } = trpcErrorOf(e);
  if (code === 'TOO_MANY_REQUESTS') return 'rateLimited';
  if (
    message === 'PRODUCT_NOT_IN_CATALOG' ||
    message === 'VARIANT_NOT_IN_CATALOG' ||
    message === 'CATEGORY_MISMATCH' ||
    message === 'PRODUCT_WITHOUT_IMAGE'
  ) {
    return 'notInCatalog';
  }
  return code ? 'provider' : 'network';
}

/**
 * Finder Replace (Prompt 16): genera la foto con el producto del catálogo en lugar del objeto
 * y la compara con la original. Regenerar consume la bolsa del plan Free (3 por reemplazo).
 */
export function ReplacePanel(props: ReplacePanelProps) {
  const { photoId, objectId, product } = props;
  const [data, setData] = useState<ReplaceData | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<ReplaceError | null>(null);
  const [saving, setSaving] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatPending, setChatPending] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState<ChatNotice | null>(null);
  const alive = useRef(true);
  const poll = useRef<ReturnType<typeof setTimeout> | null>(null);

  const apply = useCallback((next: ReplaceData) => {
    setData(next);
    if (next.render?.status === 'running') {
      setBusy(true);
      poll.current = setTimeout(() => {
        api.finderReplace.get
          .query({ sessionId: next.sessionId })
          .then((d) => {
            if (alive.current) apply(d);
          })
          .catch((e: unknown) => {
            if (!alive.current) return;
            setError(requestError(e));
            setBusy(false);
          });
      }, POLL_MS);
      return;
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    alive.current = true;
    api.finderReplace.start
      .mutate({
        photoId,
        objectId,
        productId: product.productId,
        ...(product.variantId ? { variantId: product.variantId } : {}),
      })
      .then((d) => {
        if (alive.current) apply(d);
      })
      .catch((e: unknown) => {
        if (!alive.current) return;
        setError(requestError(e));
        setBusy(false);
      });
    return () => {
      alive.current = false;
      if (poll.current) clearTimeout(poll.current);
    };
  }, [apply, objectId, photoId, product.productId, product.variantId]);

  // Conversación guardada de esta sesión (si el diseñador vuelve al mismo reemplazo).
  const sessionId = data?.sessionId;
  useEffect(() => {
    if (!sessionId) return;
    api.finderReplace.chatHistory
      .query({ sessionId })
      .then((messages) => {
        if (alive.current) setChatMessages(messages);
      })
      .catch(() => {
        // Sin historial el chat sigue funcionando.
      });
  }, [sessionId]);

  const sendChat = (message: string) => {
    if (!data) return;
    setChatPending(message);
    setChatNotice(null);
    api.finderReplace.chat
      .mutate({ sessionId: data.sessionId, message })
      .then((r) => {
        if (!alive.current) return;
        setChatMessages((m) => [...m, r.message]);
        apply(r.session);
        // "Muéstrame otra opción": vuelve a los resultados del Finder (tras leer la respuesta).
        if (r.action === 'back_to_results') {
          setTimeout(() => {
            if (alive.current) props.onBack();
          }, 900);
        }
      })
      .catch((e: unknown) => {
        if (!alive.current) return;
        const { code, message: reason } = trpcErrorOf(e);
        if (reason === 'REGENERATION_LIMIT') {
          // Bolsa agotada (p. ej. desde otra pestaña): se bloquea el chat y se avisa.
          setData((d) => (d ? { ...d, regenerations: { ...d.regenerations, remaining: 0 } } : d));
          setUpgradeOpen(true);
        } else if (reason === 'RENDER_IN_PROGRESS') setChatNotice('busy');
        else if (code === 'TOO_MANY_REQUESTS') setChatNotice('rateLimited');
        else setChatNotice('network');
      })
      .finally(() => {
        if (alive.current) setChatPending(null);
      });
  };

  const regenerate = () => {
    if (!data) return;
    if (data.render?.status === 'succeeded' && data.regenerations.remaining === 0) {
      setUpgradeOpen(true);
      return;
    }
    setBusy(true);
    setError(null);
    api.finderReplace.regenerate
      .mutate({ sessionId: data.sessionId })
      .then((d) => {
        if (alive.current) apply(d);
      })
      .catch((e: unknown) => {
        if (!alive.current) return;
        setBusy(false);
        if (trpcErrorOf(e).message === 'REGENERATION_LIMIT') setUpgradeOpen(true);
        else setError(requestError(e));
      });
  };

  const save = () => {
    const render = data?.render;
    if (render?.status !== 'succeeded') return;
    setSaving(true);
    api.finderReplace.save
      .mutate({ renderId: render.id })
      .then((saved) => {
        if (!alive.current || !saved) return;
        setData((d) => (d ? { ...d, render: saved } : d));
        props.onSaved();
      })
      .catch((e: unknown) => {
        if (alive.current) setError(requestError(e));
      })
      .finally(() => {
        if (alive.current) setSaving(false);
      });
  };

  return (
    <ReplaceView
      {...props}
      data={data}
      busy={busy}
      error={error}
      saving={saving}
      upgradeOpen={upgradeOpen}
      onUpgradeOpenChange={setUpgradeOpen}
      onRegenerate={regenerate}
      onSave={save}
      chat={{
        messages: chatMessages,
        pending: chatPending,
        notice: chatNotice,
        onSend: sendChat,
      }}
    />
  );
}

export interface ReplaceViewProps extends ReplacePanelProps {
  data: ReplaceData | null;
  busy: boolean;
  error: ReplaceError | null;
  saving: boolean;
  upgradeOpen: boolean;
  onUpgradeOpenChange: (open: boolean) => void;
  onRegenerate: () => void;
  onSave: () => void;
  /** Chat IA acotado (Prompt 18); sin él, la vista es la del Prompt 16. */
  chat?: Pick<ReplaceChatProps, 'messages' | 'pending' | 'notice' | 'onSend'>;
}

/** Vista sin estado (testeable). */
export function ReplaceView({
  photoUrl,
  objectName,
  product,
  data,
  busy,
  error,
  saving,
  upgradeOpen,
  onUpgradeOpenChange,
  onRegenerate,
  onSave,
  onBack,
  chat,
}: ReplaceViewProps) {
  const t = useTranslations('finder.swap');
  const [mode, setMode] = useState<'slider' | 'side'>('slider');
  const render = data?.render ?? null;
  const ready = render?.status === 'succeeded' && render.viewUrl !== null;
  const failed = !busy && (error !== null || render?.status === 'failed');
  const failure: string | null = error ?? render?.error ?? null;
  const remaining = data?.regenerations.remaining;
  const saved = render?.savedAt !== null && render?.savedAt !== undefined;

  return (
    <section
      className="grid gap-4 rounded-lg border p-4"
      aria-labelledby="finder-replace-title"
      aria-busy={busy}
      data-testid="finder-replace"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h3 id="finder-replace-title" className="text-lg font-semibold">
            {t('title', { product: product.name })}
          </h3>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {busy
              ? t('generating', { product: product.name })
              : ready
                ? t('replaces', { object: objectName })
                : null}
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={onBack} data-testid="finder-replace-back">
          <ArrowLeft aria-hidden="true" />
          {t('back')}
        </Button>
      </div>

      {busy ? (
        <div className="grid gap-2" data-testid="finder-replace-generating">
          <Skeleton className="aspect-[4/3] w-full" />
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Sparkles aria-hidden="true" className="size-4" />
            {t('generatingHint')}
          </p>
        </div>
      ) : null}

      {failed && failure ? (
        <Card className="border-danger/40">
          <CardContent className="grid gap-3 pt-6" role="alert" data-testid="finder-replace-error">
            <p className="flex items-start gap-2 text-sm">
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-danger-foreground"
              />
              {t(`errors.${failure}`)}
            </p>
            {failure !== 'notInCatalog' && data ? (
              <div>
                <Button size="sm" onClick={onRegenerate}>
                  <RefreshCw aria-hidden="true" />
                  {t('retry')}
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {!busy && ready ? (
        <div className="grid gap-3">
          <div className="flex justify-end">
            <div
              className="inline-flex rounded-md border p-0.5"
              role="group"
              aria-label={t('view')}
            >
              <Button
                size="sm"
                variant={mode === 'slider' ? 'secondary' : 'ghost'}
                aria-pressed={mode === 'slider'}
                onClick={() => {
                  setMode('slider');
                }}
              >
                <SplitSquareHorizontal aria-hidden="true" />
                {t('slider')}
              </Button>
              <Button
                size="sm"
                variant={mode === 'side' ? 'secondary' : 'ghost'}
                aria-pressed={mode === 'side'}
                onClick={() => {
                  setMode('side');
                }}
              >
                <Columns2 aria-hidden="true" />
                {t('sideBySide')}
              </Button>
            </div>
          </div>
          {mode === 'slider' ? (
            <BeforeAfter
              beforeSrc={photoUrl}
              afterSrc={render.viewUrl ?? ''}
              beforeLabel={t('before')}
              afterLabel={t('after')}
              sliderLabel={t('sliderLabel')}
              beforeAlt={t('beforeAlt')}
              afterAlt={t('afterAlt', { product: product.name })}
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2" data-testid="finder-replace-side">
              <figure className="grid gap-1">
                {/* Fotos privadas firmadas: <img> simple (sin optimizador de Next). */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoUrl} alt={t('beforeAlt')} className="w-full rounded-md" />
                <figcaption className="text-xs text-muted-foreground">{t('before')}</figcaption>
              </figure>
              <figure className="grid gap-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={render.viewUrl ?? ''}
                  alt={t('afterAlt', { product: product.name })}
                  className="w-full rounded-md"
                />
                <figcaption className="text-xs text-muted-foreground">{t('after')}</figcaption>
              </figure>
            </div>
          )}
          {chat && data ? (
            <ReplaceChat
              {...chat}
              remaining={data.regenerations.remaining}
              limit={data.regenerations.limit}
              // Mientras se genera una imagen, este bloque no se muestra.
              disabled={saving}
              onSeePremium={() => {
                onUpgradeOpenChange(true);
              }}
            />
          ) : null}
        </div>
      ) : null}

      {data ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={onSave}
            disabled={!ready || busy || saving || saved}
            data-testid="finder-replace-save"
          >
            {saved ? <Check aria-hidden="true" /> : <Save aria-hidden="true" />}
            {saved ? t('saved') : t('save')}
          </Button>
          <Button
            variant="outline"
            onClick={onRegenerate}
            disabled={busy || !ready}
            data-testid="finder-replace-regenerate"
          >
            <RefreshCw aria-hidden="true" />
            {remaining === null || remaining === undefined
              ? t('regenerate')
              : t('regenerateLeft', { count: remaining })}
          </Button>
          {/* Configurador (Prompt 17): abre la ficha con esta misma variante preseleccionada. */}
          <Link
            href={`/products/${product.productId}${product.variantId ? `?variant=${product.variantId}` : ''}`}
            className={buttonVariants({ variant: 'outline' })}
            data-testid="finder-replace-customize"
          >
            <Wand2 aria-hidden="true" />
            {t('customize')}
          </Link>
          <Button variant="ghost" onClick={onBack}>
            {t('backToCatalog')}
          </Button>
        </div>
      ) : null}

      <Dialog open={upgradeOpen} onOpenChange={onUpgradeOpenChange}>
        <DialogContent data-testid="finder-replace-upgrade">
          <DialogHeader>
            <DialogTitle>{t('upgrade.title')}</DialogTitle>
            <DialogDescription>
              {t('upgrade.description', { limit: data?.regenerations.limit ?? 3 })}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('upgrade.soon')}</p>
          <DialogFooter>
            <Button
              onClick={() => {
                onUpgradeOpenChange(false);
              }}
            >
              {t('upgrade.ok')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
