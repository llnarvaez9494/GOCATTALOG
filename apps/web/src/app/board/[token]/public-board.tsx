'use client';

import type { PublicBoard, PublicBoardPin } from '@gocattalog/domain';
import { Button, ErrorState, LocaleSwitcher, PoweredByFooter, Skeleton } from '@gocattalog/ui';
import { Heart, ImageIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { Lightbox } from '@/components/boards/lightbox';
import { MasonryGrid, MasonryItem } from '@/components/boards/masonry';
import { api, trpcErrorOf } from '@/lib/trpc';

const VIEWER_KEY = 'gocattalog.board-viewer';

/** Id anónimo del visitante (solo para no contar dos veces su "Me gusta"). */
function viewerId(): string | undefined {
  try {
    const saved = window.localStorage.getItem(VIEWER_KEY);
    if (saved) return saved;
    const fresh = crypto.randomUUID();
    window.localStorage.setItem(VIEWER_KEY, fresh);
    return fresh;
  } catch {
    return undefined;
  }
}

type Load =
  | { status: 'loading' }
  | { status: 'ready'; board: PublicBoard }
  | { status: 'error'; notFound: boolean };

/**
 * Enlace público del tablero (/board/<token>): modo presentación SIN login. El servidor solo
 * entrega foto, nombre del producto y "me gusta": aquí no existe ningún precio que mostrar.
 */
export function PublicBoardView({ token }: { token: string }) {
  const t = useTranslations('boards');
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [viewer, setViewer] = useState<string | undefined>(undefined);
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);

  const fetchBoard = useCallback(() => {
    const id = viewerId();
    setViewer(id);
    setLoad({ status: 'loading' });
    api.boards.publicView
      .query({ token, ...(id ? { viewerId: id } : {}) })
      .then((board) => {
        setLoad({ status: 'ready', board });
      })
      .catch((e: unknown) => {
        setLoad({ status: 'error', notFound: trpcErrorOf(e).code === 'NOT_FOUND' });
      });
  }, [token]);
  useEffect(fetchBoard, [fetchBoard]);

  const titleOf = (pin: PublicBoardPin) =>
    pin.title ?? (pin.type === 'ai_generation' ? t('pin.aiTitle') : t('pin.imageTitle'));

  const toggleLike = (pin: PublicBoardPin) => {
    if (!viewer || load.status !== 'ready') return;
    const liked = !pin.likedByMe;
    const patch = (likes: number, likedByMe: boolean) => {
      setLoad((s) =>
        s.status === 'ready'
          ? {
              ...s,
              board: {
                ...s.board,
                pins: s.board.pins.map((p) => (p.id === pin.id ? { ...p, likes, likedByMe } : p)),
              },
            }
          : s,
      );
    };
    patch(Math.max(0, pin.likes + (liked ? 1 : -1)), liked);
    api.boards.publicLike
      .mutate({ token, pinId: pin.id, viewerId: viewer, liked })
      .then((r) => {
        patch(r.likes, r.liked);
      })
      .catch(() => {
        patch(pin.likes, pin.likedByMe);
      });
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {t('viewer.presentation')}
          </span>
          <LocaleSwitcher />
        </div>
      </header>
      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-8 px-4 py-8 sm:px-6">
        {load.status === 'loading' ? (
          <div className="grid gap-4" aria-busy="true">
            <Skeleton className="h-10 w-1/2" />
            <Skeleton className="h-64" />
          </div>
        ) : load.status === 'error' ? (
          <ErrorState
            description={load.notFound ? t('viewer.notFound') : t('viewer.loadError')}
            onRetry={load.notFound ? undefined : fetchBoard}
          />
        ) : (
          <>
            <div className="grid gap-1">
              <h1 className="text-3xl font-semibold tracking-tight" data-testid="public-board-name">
                {load.board.name}
              </h1>
              {load.board.description ? (
                <p className="text-muted-foreground">{load.board.description}</p>
              ) : null}
            </div>
            {load.board.pins.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('viewer.empty')}</p>
            ) : null}
            {[...load.board.sections, { id: null, name: '' }].map((section) => {
              const pins = load.board.pins.filter((p) => p.sectionId === section.id);
              if (pins.length === 0) return null;
              return (
                <section
                  key={section.id ?? 'none'}
                  className="grid gap-3"
                  aria-label={section.name || undefined}
                >
                  {section.name ? (
                    <h2 className="border-b pb-1 text-lg font-semibold">{section.name}</h2>
                  ) : null}
                  <MasonryGrid>
                    {pins.map((pin) => (
                      <MasonryItem
                        key={pin.id}
                        width={pin.width}
                        height={pin.height}
                        data-testid="public-pin"
                      >
                        <article className="overflow-hidden rounded-lg border bg-background">
                          <button
                            type="button"
                            className="block w-full cursor-zoom-in bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                            onClick={() => {
                              setLightbox({ src: pin.imageUrl, title: titleOf(pin) });
                            }}
                            aria-label={t('pin.openImage')}
                          >
                            {pin.imageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={pin.imageUrl}
                                alt={titleOf(pin)}
                                className="block w-full"
                                loading="lazy"
                              />
                            ) : (
                              <ImageIcon aria-hidden="true" className="m-8 size-6" />
                            )}
                          </button>
                          <div className="flex items-center justify-between gap-2 p-3">
                            <p className="text-sm font-medium">{titleOf(pin)}</p>
                            <Button
                              size="sm"
                              variant={pin.likedByMe ? 'secondary' : 'ghost'}
                              aria-pressed={pin.likedByMe}
                              disabled={!viewer}
                              onClick={() => {
                                toggleLike(pin);
                              }}
                              data-testid="public-like"
                            >
                              <Heart
                                aria-hidden="true"
                                className={pin.likedByMe ? 'fill-current' : undefined}
                              />
                              {pin.likedByMe ? t('viewer.liked') : t('viewer.like')}
                              {pin.likes > 0 ? ` · ${String(pin.likes)}` : ''}
                            </Button>
                          </div>
                        </article>
                      </MasonryItem>
                    ))}
                  </MasonryGrid>
                </section>
              );
            })}
          </>
        )}
      </main>
      <PoweredByFooter />
      <Lightbox
        image={lightbox}
        onClose={() => {
          setLightbox(null);
        }}
      />
    </div>
  );
}
