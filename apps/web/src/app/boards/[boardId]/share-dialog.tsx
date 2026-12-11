'use client';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@gocattalog/ui';
import { Copy, Globe, Lock, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import type { BoardView } from './pin-card';

/** "Compartir tablero": enlace único /board/<token>, público/privado y regenerar enlace. */
export function ShareDialog({
  board,
  open,
  busy,
  onOpenChange,
  onVisibility,
  onRegenerate,
}: {
  board: BoardView['board'];
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onVisibility: (isPublic: boolean) => void;
  onRegenerate: () => void;
}) {
  const t = useTranslations('boards.share');
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState('');
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);
  useEffect(() => {
    setCopied(false);
  }, [board.sharePath]);
  const url = `${origin}${board.sharePath}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="board-share-dialog">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <label className="grid gap-1 text-sm font-medium">
          {t('link')}
          <span className="flex gap-2">
            <Input readOnly value={url} data-testid="board-share-url" />
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void navigator.clipboard
                  .writeText(url)
                  .then(() => {
                    setCopied(true);
                  })
                  .catch(() => undefined);
              }}
            >
              <Copy aria-hidden="true" />
              {copied ? t('copied') : t('copy')}
            </Button>
          </span>
        </label>
        {!board.isPublic ? (
          <p
            className="rounded-md border border-warning/50 bg-warning/10 p-2 text-sm"
            role="status"
          >
            {t('privateNote')}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            variant={board.isPublic ? 'outline' : 'primary'}
            disabled={busy}
            onClick={() => {
              onVisibility(!board.isPublic);
            }}
            data-testid="board-share-visibility"
          >
            {board.isPublic ? <Lock aria-hidden="true" /> : <Globe aria-hidden="true" />}
            {board.isPublic ? t('makePrivate') : t('makePublic')}
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={onRegenerate}
            title={t('regenerateHint')}
          >
            <RefreshCw aria-hidden="true" />
            {t('regenerate')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t('regenerateHint')}</p>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t('close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
