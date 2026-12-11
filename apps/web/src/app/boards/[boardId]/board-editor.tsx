'use client';

import { movePinOrder, movePinStep } from '@gocattalog/domain';
import { Badge, Button, ErrorState, Input, Skeleton } from '@gocattalog/ui';
import { ArrowLeft, FolderPlus, Globe, Lock, Pencil, Plus, Share2, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';

import { Lightbox } from '@/components/boards/lightbox';
import { MasonryGrid } from '@/components/boards/masonry';
import { boardErrorKey, type BoardErrorKey } from '@/lib/boards';
import { api, trpcErrorOf } from '@/lib/trpc';

import { AddPinDialog } from './add-pin-dialog';
import { PinCard, usePinTitle, type BoardPin, type BoardView } from './pin-card';
import { ShareDialog } from './share-dialog';

type Load = { status: 'loading' } | { status: 'ready' } | { status: 'error'; notFound: boolean };

/** Pines de una sección (null = "sin sección") en su orden. */
const pinsOf = (view: BoardView, sectionId: string | null) =>
  view.pins.filter((p) => p.sectionId === sectionId);

/**
 * Interior del tablero (Prompt 19): masonry con secciones, botón flotante "Añadir pin",
 * "Compartir tablero" y acciones de cada pin. Ordenar = arrastrar y soltar o botones ↑/↓
 * (optimista; si el servidor dice que el orden cambió en otra pestaña, se recarga).
 */
export function BoardEditor({ boardId }: { boardId: string }) {
  const t = useTranslations('boards');
  const router = useRouter();
  const titleOf = usePinTitle();
  const [view, setView] = useState<BoardView | null>(null);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<BoardErrorKey | null>(null);
  const [announce, setAnnounce] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);
  const [newSection, setNewSection] = useState('');
  const dragged = useRef<BoardPin | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const refresh = useCallback(() => {
    return api.boards.get
      .query({ boardId })
      .then((v) => {
        if (!alive.current) return;
        setView(v);
        setLoad({ status: 'ready' });
      })
      .catch((e: unknown) => {
        if (!alive.current) return;
        setLoad({ status: 'error', notFound: trpcErrorOf(e).code === 'NOT_FOUND' });
      });
  }, [boardId]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Ejecuta una acción del servidor; al terminar recarga (salvo que se pida lo contrario). */
  const run = (action: () => Promise<unknown>, reload = true) => {
    setBusy(true);
    setError(null);
    return action()
      .then(() => (reload ? refresh() : undefined))
      .catch((e: unknown) => {
        if (!alive.current) return;
        setError(boardErrorKey(e));
        return refresh();
      })
      .finally(() => {
        if (alive.current) setBusy(false);
      });
  };

  if (load.status === 'error') {
    return (
      <ErrorState
        description={load.notFound ? t('notFound') : t('loadError')}
        onRetry={
          load.notFound
            ? undefined
            : () => {
                void refresh();
              }
        }
      />
    );
  }
  if (!view) {
    return (
      <div className="grid gap-4" aria-busy="true">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  const current = view;

  /** Orden nuevo de una sección: se aplica al instante y se guarda (rollback si falla). */
  const reorder = (sectionId: string | null, ids: string[], moved: BoardPin) => {
    const byId = new Map(current.pins.map((p) => [p.id, p]));
    const others = current.pins.filter((p) => p.sectionId !== sectionId);
    const ordered = ids.map((id) => byId.get(id)).filter((p): p is BoardPin => Boolean(p));
    setView({ ...current, pins: [...others, ...ordered] });
    setAnnounce(t('pin.moved', { position: ids.indexOf(moved.id) + 1, total: ids.length }));
    void run(() => api.boards.reorderPins.mutate({ boardId, sectionId, pinIds: ids }), false);
  };

  const step = (pin: BoardPin, delta: -1 | 1) => {
    const ids = pinsOf(current, pin.sectionId).map((p) => p.id);
    reorder(pin.sectionId, movePinStep(ids, pin.id, delta), pin);
  };

  const moveTo = (pin: BoardPin, sectionId: string | null, index?: number) => {
    void run(() =>
      api.boards.movePin.mutate({
        pinId: pin.id,
        sectionId,
        ...(index !== undefined ? { index } : {}),
      }),
    );
  };

  /** Soltar un pin sobre otro: misma sección = reordenar; otra = mover a esa posición. */
  const dropOn = (target: BoardPin) => {
    const pin = dragged.current;
    dragged.current = null;
    if (!pin || pin.id === target.id) return;
    const ids = pinsOf(current, target.sectionId).map((p) => p.id);
    const index = ids.indexOf(target.id);
    if (pin.sectionId === target.sectionId) {
      reorder(target.sectionId, movePinOrder(ids, pin.id, index), pin);
    } else {
      moveTo(pin, target.sectionId, index);
    }
  };
  const dropOnSection = (sectionId: string | null) => {
    const pin = dragged.current;
    dragged.current = null;
    if (pin && pin.sectionId !== sectionId) moveTo(pin, sectionId);
  };

  const open = (pin: BoardPin) => {
    if (pin.type === 'product' && pin.productId) {
      router.push(`/products/${pin.productId}`);
      return;
    }
    if (pin.imageUrl) setLightbox({ src: pin.imageUrl, title: titleOf(pin) });
  };

  const addSection = (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = newSection.trim();
    if (!name) return;
    setNewSection('');
    void run(() => api.boards.createSection.mutate({ boardId, name }));
  };

  const groups: { id: string | null; name: string }[] = [
    ...current.sections,
    { id: null, name: t('sections.unsectioned') },
  ];
  const coverId = current.board.coverPinId ?? current.pins[0]?.id ?? null;

  return (
    <div className="grid gap-6 pb-24">
      <div className="grid gap-3">
        <Link
          href="/boards"
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {t('back')}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
              {current.board.name}
              <Badge variant={current.board.isPublic ? 'info' : 'muted'}>
                {current.board.isPublic ? (
                  <Globe aria-hidden="true" />
                ) : (
                  <Lock aria-hidden="true" />
                )}
                {current.board.isPublic ? t('public') : t('private')}
              </Badge>
            </h1>
            {current.board.description ? (
              <p className="text-sm text-muted-foreground">{current.board.description}</p>
            ) : null}
          </div>
          <Button
            variant="outline"
            onClick={() => {
              setShareOpen(true);
            }}
            data-testid="board-share"
          >
            <Share2 aria-hidden="true" />
            {t('share.button')}
          </Button>
        </div>
        <form className="flex max-w-md gap-2" onSubmit={addSection}>
          <label className="sr-only" htmlFor="board-new-section">
            {t('sections.add')}
          </label>
          <Input
            id="board-new-section"
            value={newSection}
            maxLength={60}
            placeholder={t('sections.placeholder')}
            onChange={(e) => {
              setNewSection(e.target.value);
            }}
            data-testid="board-section-name"
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={busy || !newSection.trim()}
            data-testid="board-section-add"
          >
            <FolderPlus aria-hidden="true" />
            {t('sections.add')}
          </Button>
        </form>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-danger-foreground" data-testid="board-error">
          {t(`errors.${error}`)}
        </p>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      {groups.map((group) => {
        const pins = pinsOf(current, group.id);
        if (group.id === null && pins.length === 0 && current.sections.length > 0) return null;
        return (
          <section
            key={group.id ?? 'none'}
            className="grid gap-3"
            aria-label={group.name}
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              dropOnSection(group.id);
            }}
            data-testid="board-section"
          >
            <div className="flex items-center gap-2 border-b pb-1">
              <h2 className="text-lg font-semibold">{group.name}</h2>
              <span className="text-xs text-muted-foreground">
                {t('pinCount', { count: pins.length })}
              </span>
              {group.id ? (
                <span className="ml-auto flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${t('sections.rename')}: ${group.name}`}
                    disabled={busy}
                    onClick={() => {
                      const name = window.prompt(t('sections.rename'), group.name)?.trim();
                      const sectionId = group.id;
                      if (name && sectionId && name !== group.name) {
                        void run(() => api.boards.renameSection.mutate({ sectionId, name }));
                      }
                    }}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-danger-foreground"
                    aria-label={`${t('sections.delete')}: ${group.name}`}
                    disabled={busy}
                    onClick={() => {
                      const sectionId = group.id;
                      if (
                        sectionId &&
                        window.confirm(t('sections.deleteConfirm', { name: group.name }))
                      ) {
                        void run(() => api.boards.deleteSection.mutate({ sectionId }));
                      }
                    }}
                    data-testid="board-section-delete"
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </span>
              ) : null}
            </div>
            {pins.length === 0 ? (
              <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                {group.id ? t('sections.empty') : t('emptyDescription')}
              </p>
            ) : (
              <MasonryGrid>
                {pins.map((pin, index) => (
                  <PinCard
                    key={pin.id}
                    pin={pin}
                    index={index}
                    total={pins.length}
                    sections={current.sections}
                    isCover={pin.id === coverId}
                    busy={busy}
                    onOpen={open}
                    onStep={step}
                    onMoveTo={(p, sectionId) => {
                      moveTo(p, sectionId);
                    }}
                    onCover={(p) => {
                      void run(() => api.boards.setCover.mutate({ boardId, pinId: p.id }));
                    }}
                    onDelete={(p) => {
                      if (window.confirm(t('pin.deleteConfirm'))) {
                        void run(() => api.boards.deletePin.mutate({ pinId: p.id }));
                      }
                    }}
                    onDragStart={(p) => {
                      dragged.current = p;
                    }}
                    onDropOn={dropOn}
                  />
                ))}
              </MasonryGrid>
            )}
          </section>
        );
      })}

      <Button
        className="fixed right-6 bottom-6 z-40 rounded-full shadow-lg"
        onClick={() => {
          setAddOpen(true);
        }}
        data-testid="board-add-pin"
      >
        <Plus aria-hidden="true" />
        {t('addPin')}
      </Button>

      <AddPinDialog
        boardId={boardId}
        sections={current.sections}
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdded={() => {
          void refresh();
        }}
      />
      <ShareDialog
        board={current.board}
        open={shareOpen}
        busy={busy}
        onOpenChange={setShareOpen}
        onVisibility={(isPublic) => {
          void run(() => api.boards.setVisibility.mutate({ boardId, isPublic }));
        }}
        onRegenerate={() => {
          void run(() => api.boards.regenerateShareLink.mutate({ boardId }));
        }}
      />
      <Lightbox
        image={lightbox}
        onClose={() => {
          setLightbox(null);
        }}
      />
    </div>
  );
}
