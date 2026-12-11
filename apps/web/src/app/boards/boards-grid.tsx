'use client';

import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Skeleton,
} from '@gocattalog/ui';
import { Globe, ImageIcon, LayoutGrid, Lock, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';

import { boardErrorKey, type BoardErrorKey } from '@/lib/boards';
import { api } from '@/lib/trpc';

export type BoardSummary = Awaited<ReturnType<typeof api.boards.list.query>>[number];

/** Diálogo "Crear tablero": nombre, descripción y Público / Privado. */
export function CreateBoardDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (boardId: string) => void;
}) {
  const t = useTranslations('boards');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<BoardErrorKey | null>(null);

  const submit = (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    api.boards.create
      .mutate({
        name: name.trim(),
        isPublic,
        ...(description.trim() ? { description: description.trim() } : {}),
      })
      .then((board) => {
        setName('');
        setDescription('');
        setIsPublic(false);
        onCreated(board.id);
      })
      .catch((err: unknown) => {
        setError(boardErrorKey(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="board-create-dialog">
        <form className="grid gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t('createTitle')}</DialogTitle>
            <DialogDescription>{t('subtitle')}</DialogDescription>
          </DialogHeader>
          <Field label={t('name')}>
            {(ids) => (
              <Input
                {...ids}
                value={name}
                maxLength={120}
                placeholder={t('namePlaceholder')}
                onChange={(e) => {
                  setName(e.target.value);
                }}
                required
                data-testid="board-name"
              />
            )}
          </Field>
          <Field label={t('description')}>
            {(ids) => (
              <Input
                {...ids}
                value={description}
                maxLength={1000}
                onChange={(e) => {
                  setDescription(e.target.value);
                }}
              />
            )}
          </Field>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">{t('visibility')}</legend>
            {(
              [
                [true, 'public', 'publicHint', Globe],
                [false, 'private', 'privateHint', Lock],
              ] as const
            ).map(([value, label, hint, Icon]) => (
              <label
                key={label}
                className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5"
              >
                <input
                  type="radio"
                  name="visibility"
                  className="mt-1"
                  checked={isPublic === value}
                  onChange={() => {
                    setIsPublic(value);
                  }}
                  data-testid={`board-visibility-${label}`}
                />
                <span className="grid gap-0.5">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    <Icon aria-hidden="true" className="size-4" />
                    {t(label)}
                  </span>
                  <span className="text-xs text-muted-foreground">{t(hint)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {error ? (
            <p role="alert" className="text-sm text-danger-foreground">
              {t(`errors.${error}`)}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy || !name.trim()} data-testid="board-create-submit">
              {busy ? t('creating') : t('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Vista de tableros: portada, título y cantidad de pines; botón "Crear tablero". */
export function BoardsGrid() {
  const t = useTranslations('boards');
  const router = useRouter();
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    api.boards.list
      .query()
      .then(setBoards)
      .catch(() => {
        setFailed(true);
      });
  }, []);
  useEffect(load, [load]);

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <Button
          onClick={() => {
            setCreateOpen(true);
          }}
          data-testid="board-create"
        >
          <Plus aria-hidden="true" />
          {t('create')}
        </Button>
      </div>

      {failed ? (
        <ErrorState description={t('loadError')} onRetry={load} />
      ) : boards === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="aspect-[4/3]" />
          ))}
        </div>
      ) : boards.length === 0 ? (
        <EmptyState
          icon={LayoutGrid}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          action={
            <Button
              onClick={() => {
                setCreateOpen(true);
              }}
            >
              <Plus aria-hidden="true" />
              {t('create')}
            </Button>
          }
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="board-list">
          {boards.map((b) => (
            <li key={b.id}>
              <Card className="overflow-hidden transition-shadow focus-within:ring-2 focus-within:ring-ring hover:shadow-md">
                <Link
                  href={`/boards/${b.id}`}
                  className="grid outline-none"
                  data-testid="board-card"
                >
                  <div className="flex aspect-[4/3] items-center justify-center bg-muted">
                    {b.coverUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={b.coverUrl} alt="" className="size-full object-cover" />
                    ) : (
                      <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
                        <ImageIcon aria-hidden="true" className="size-6" />
                        {t('noCover')}
                      </span>
                    )}
                  </div>
                  <div className="grid gap-1 p-3">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{b.name}</span>
                      <Badge variant={b.isPublic ? 'info' : 'muted'}>
                        {b.isPublic ? <Globe aria-hidden="true" /> : <Lock aria-hidden="true" />}
                        {b.isPublic ? t('public') : t('private')}
                      </Badge>
                    </span>
                    <span className="text-xs text-muted-foreground" data-testid="board-pin-count">
                      {t('pinCount', { count: b.pinCount })}
                    </span>
                  </div>
                </Link>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <CreateBoardDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(id) => {
          setCreateOpen(false);
          router.push(`/boards/${id}`);
        }}
      />
    </div>
  );
}
