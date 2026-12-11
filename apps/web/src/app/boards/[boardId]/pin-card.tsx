'use client';

import { Badge, Button, inputClassName } from '@gocattalog/ui';
import { ArrowDown, ArrowUp, GripVertical, Heart, ImageIcon, Star, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { DragEvent } from 'react';

import { MasonryItem } from '@/components/boards/masonry';
import type { api } from '@/lib/trpc';

export type BoardView = Awaited<ReturnType<typeof api.boards.get.query>>;
export type BoardPin = BoardView['pins'][number];
export type BoardSection = BoardView['sections'][number];

export interface PinCardProps {
  pin: BoardPin;
  index: number;
  total: number;
  sections: BoardSection[];
  isCover: boolean;
  busy: boolean;
  onOpen: (pin: BoardPin) => void;
  onStep: (pin: BoardPin, delta: -1 | 1) => void;
  onMoveTo: (pin: BoardPin, sectionId: string | null) => void;
  onCover: (pin: BoardPin) => void;
  onDelete: (pin: BoardPin) => void;
  onDragStart: (pin: BoardPin) => void;
  onDropOn: (pin: BoardPin) => void;
}

/** Título visible del pin (los de IA e imágenes subidas no tienen nombre de producto). */
export function usePinTitle() {
  const t = useTranslations('boards.pin');
  return (pin: Pick<BoardPin, 'type' | 'title'>) =>
    pin.title ?? (pin.type === 'ai_generation' ? t('aiTitle') : t('imageTitle'));
}

/** Tarjeta de un pin en el editor: abrir, ↑/↓, arrastrar, mover a sección, portada, eliminar. */
export function PinCard(props: PinCardProps) {
  const t = useTranslations('boards');
  const titleOf = usePinTitle();
  const { pin } = props;
  const title = titleOf(pin);
  const allow = (e: DragEvent) => {
    e.preventDefault();
  };
  return (
    <MasonryItem
      width={pin.width}
      height={pin.height}
      draggable={!props.busy}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', pin.id);
        props.onDragStart(pin);
      }}
      onDragOver={allow}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        props.onDropOn(pin);
      }}
      data-testid="board-pin"
      data-pin-id={pin.id}
    >
      <article className="group grid gap-2 overflow-hidden rounded-lg border bg-background">
        <button
          type="button"
          className="relative block w-full cursor-zoom-in bg-muted text-left focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => {
            props.onOpen(pin);
          }}
          aria-label={pin.type === 'product' ? t('pin.open', { title }) : t('pin.openImage')}
          data-testid="board-pin-open"
        >
          {pin.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pin.imageUrl} alt={title} className="block w-full" loading="lazy" />
          ) : (
            <span className="flex aspect-square items-center justify-center">
              <ImageIcon aria-hidden="true" className="size-6 text-muted-foreground" />
            </span>
          )}
          <span
            className="absolute top-2 left-2 hidden rounded bg-background/80 p-1 group-hover:block"
            aria-hidden="true"
            title={t('pin.drag')}
          >
            <GripVertical className="size-4" />
          </span>
          {props.isCover ? (
            <Badge className="absolute top-2 right-2" variant="primary">
              <Star aria-hidden="true" />
              {t('pin.isCover')}
            </Badge>
          ) : null}
        </button>
        <div className="grid gap-2 px-3 pb-3">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-medium leading-snug">{title}</p>
            {pin.likes > 0 ? (
              <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                <Heart aria-hidden="true" className="size-3" />
                {t('pin.likes', { count: pin.likes })}
              </span>
            ) : null}
          </div>
          {!pin.available ? <Badge variant="warning">{t('pin.unavailable')}</Badge> : null}
          {pin.notes ? <p className="text-xs text-muted-foreground">{pin.notes}</p> : null}
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t('pin.moveTo')}
            <select
              className={`${inputClassName} h-8 text-xs`}
              value={pin.sectionId ?? ''}
              disabled={props.busy}
              onChange={(e) => {
                props.onMoveTo(pin, e.target.value || null);
              }}
              data-testid="board-pin-move"
            >
              <option value="">{t('sections.unsectioned')}</option>
              {props.sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={props.busy || props.index === 0}
              aria-label={t('pin.moveUp', { title })}
              onClick={() => {
                props.onStep(pin, -1);
              }}
              data-testid="board-pin-up"
            >
              <ArrowUp aria-hidden="true" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={props.busy || props.index === props.total - 1}
              aria-label={t('pin.moveDown', { title })}
              onClick={() => {
                props.onStep(pin, 1);
              }}
              data-testid="board-pin-down"
            >
              <ArrowDown aria-hidden="true" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={props.busy || props.isCover}
              aria-label={t('pin.cover')}
              title={t('pin.cover')}
              onClick={() => {
                props.onCover(pin);
              }}
            >
              <Star aria-hidden="true" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto text-danger-foreground"
              disabled={props.busy}
              aria-label={t('pin.delete')}
              title={t('pin.delete')}
              onClick={() => {
                props.onDelete(pin);
              }}
              data-testid="board-pin-delete"
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        </div>
      </article>
    </MasonryItem>
  );
}
