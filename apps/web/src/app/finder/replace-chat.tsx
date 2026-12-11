'use client';

import { CHAT_MAX_LENGTH } from '@gocattalog/domain';
import { Button, Input } from '@gocattalog/ui';
import { Bot, Loader2, Lock, MessageSquare, Send, User } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';

import type { api } from '@/lib/trpc';

export type ChatMessage = Awaited<ReturnType<typeof api.finderReplace.chatHistory.query>>[number];
/** Aviso local (sin mensaje guardado): bolsa agotada, render en curso, red… */
export type ChatNotice = 'busy' | 'rateLimited' | 'network';

export interface ReplaceChatProps {
  messages: ChatMessage[];
  /** Texto enviado que todavía espera respuesta del servidor. */
  pending: string | null;
  notice: ChatNotice | null;
  /** Regeneraciones restantes (null = Premium, sin tope) y tope del plan. */
  remaining: number | null;
  limit: number | null;
  /** Imagen generándose (no se puede enviar). */
  disabled: boolean;
  onSend: (message: string) => void;
  onSeePremium: () => void;
}

const EXAMPLES = ['color', 'size', 'remove'] as const;

/** Respuesta del asistente: sale del resultado que guardó el servidor (no de texto de la IA). */
export function useChatReply() {
  const t = useTranslations('finder.chat');
  return (m: ChatMessage): string => {
    const p = m.params;
    if (m.outcome === 'rejected') {
      const reason = m.reason ?? 'out_of_scope';
      return t.has(`reply.${reason}`) ? t(`reply.${reason}`) : t('reply.out_of_scope');
    }
    if (m.outcome === 'navigate') return t('reply.other_option');
    if (m.outcome === 'failed') return t('reply.failed');
    if (m.outcome === 'not_found') {
      const target = p?.intent === 'remove_object' ? p.target : 'other';
      return t('reply.not_found', { target: t(`target.${target}`) });
    }
    switch (p?.intent) {
      case 'change_color': {
        if (!p.color && !p.shade && p.material) {
          return t('reply.change_material', { value: t(`material.${p.material}`) });
        }
        const value = [
          p.color ? t(`color.${p.color}`) : null,
          p.shade ? t(`shade.${p.shade}`) : null,
          p.material ? `(${t(`material.${p.material}`)})` : null,
        ]
          .filter(Boolean)
          .join(' ');
        return t('reply.change_color', { value });
      }
      case 'resize':
        return t('reply.resize', { size: p.size });
      case 'move':
        return t('reply.move', { direction: t(`direction.${p.direction}`) });
      case 'remove_object':
        return t('reply.remove_object', { target: t(`target.${p.target}`) });
      default:
        return t('reply.out_of_scope');
    }
  };
}

/**
 * Chat IA acotado (Prompt 18), debajo de la comparación Antes/Después. No es un chat libre:
 * el servidor solo acepta color/tela, tamaño, posición, quitar un objeto u "otra opción"; cada
 * cambio aplicado consume 1 regeneración y, con la bolsa agotada, el input se bloquea.
 */
export function ReplaceChat(props: ReplaceChatProps) {
  const t = useTranslations('finder.chat');
  const reply = useChatReply();
  const inputId = useId();
  const [text, setText] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  const locked = props.remaining === 0;
  const sending = props.pending !== null;
  const canSend = !locked && !sending && !props.disabled && text.trim() !== '';

  useEffect(() => {
    const list = listRef.current;
    if (list && typeof list.scrollTo === 'function') {
      list.scrollTo({ top: list.scrollHeight });
    }
  }, [props.messages.length, props.pending]);

  const submit = (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canSend) return;
    props.onSend(text.trim());
    setText('');
  };

  return (
    <section
      className="grid gap-3 rounded-md border bg-muted/20 p-3"
      aria-labelledby={`${inputId}-title`}
      data-testid="finder-chat"
    >
      <div className="grid gap-0.5">
        <h4 id={`${inputId}-title`} className="flex items-center gap-2 text-sm font-semibold">
          <MessageSquare aria-hidden="true" className="size-4" />
          {t('title')}
        </h4>
        <p className="text-xs text-muted-foreground">{t('intro')}</p>
      </div>

      {props.messages.length > 0 || sending ? (
        <ol
          ref={listRef}
          className="grid max-h-64 gap-2 overflow-y-auto pr-1"
          aria-live="polite"
          data-testid="finder-chat-messages"
        >
          {props.messages.map((m) => (
            <li key={m.id} className="grid gap-1.5">
              <Bubble who="you" label={t('you')}>
                {m.message}
              </Bubble>
              <Bubble who="assistant" label={t('assistant')} outcome={m.outcome}>
                {reply(m)}
              </Bubble>
            </li>
          ))}
          {props.pending !== null ? (
            <li className="grid gap-1.5">
              <Bubble who="you" label={t('you')}>
                {props.pending}
              </Bubble>
              <p
                className="flex items-center gap-2 text-xs text-muted-foreground"
                data-testid="finder-chat-sending"
              >
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                {t('sending')}
              </p>
            </li>
          ) : null}
        </ol>
      ) : null}

      {props.notice ? (
        <p className="text-xs text-danger-foreground" role="alert" data-testid="finder-chat-notice">
          {t(`reply.${props.notice}`)}
        </p>
      ) : null}

      {locked ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-md border border-warning/50 bg-warning/10 p-2 text-sm"
          role="status"
          data-testid="finder-chat-locked"
        >
          <Lock aria-hidden="true" className="size-4 shrink-0" />
          <span className="flex-1">{t('locked', { limit: props.limit ?? 3 })}</span>
          <Button size="sm" variant="outline" onClick={props.onSeePremium}>
            {t('seePremium')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5" aria-label={t('examplesLabel')} role="group">
          {EXAMPLES.map((key) => (
            <button
              key={key}
              type="button"
              className="rounded-full border bg-background px-2.5 py-1 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
              disabled={sending || props.disabled}
              onClick={() => {
                setText(t(`examples.${key}`));
              }}
              data-testid={`finder-chat-example-${key}`}
            >
              {t(`examples.${key}`)}
            </button>
          ))}
        </div>
      )}

      <form className="flex items-center gap-2" onSubmit={submit}>
        <label htmlFor={inputId} className="sr-only">
          {t('label')}
        </label>
        <Input
          id={inputId}
          value={text}
          maxLength={CHAT_MAX_LENGTH}
          placeholder={t('placeholder')}
          disabled={locked || sending || props.disabled}
          onChange={(e) => {
            setText(e.target.value);
          }}
          autoComplete="off"
          data-testid="finder-chat-input"
        />
        <Button type="submit" disabled={!canSend} data-testid="finder-chat-send">
          {sending ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <Send aria-hidden="true" />
          )}
          {t('send')}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground" data-testid="finder-chat-cost">
        {props.remaining === null
          ? t('costPremium')
          : t('cost', { remaining: props.remaining, limit: props.limit ?? 3 })}
      </p>
    </section>
  );
}

function Bubble({
  who,
  label,
  outcome,
  children,
}: {
  who: 'you' | 'assistant';
  label: string;
  outcome?: ChatMessage['outcome'];
  children: string;
}) {
  const Icon = who === 'you' ? User : Bot;
  const tone =
    who === 'you'
      ? 'justify-self-end bg-primary text-primary-foreground'
      : outcome === 'applied' || outcome === 'navigate'
        ? 'bg-background border'
        : 'bg-warning/10 border border-warning/40';
  return (
    <div
      className={`flex max-w-[90%] items-start gap-2 rounded-lg px-3 py-2 text-sm ${tone}`}
      data-testid={who === 'you' ? 'finder-chat-user' : 'finder-chat-reply'}
      data-outcome={outcome}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 opacity-70" />
      <span>
        <span className="sr-only">{label}: </span>
        {children}
      </span>
    </div>
  );
}
