'use client';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  inputClassName,
  Input,
  SpacePhotoUpload,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@gocattalog/ui';
import { useSpacePhotoUpload } from '@gocattalog/ui/upload';
import { Check, Plus, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';

import { boardErrorKey, boardUploadDeps, type BoardErrorKey } from '@/lib/boards';
import { api } from '@/lib/trpc';

import type { BoardSection } from './pin-card';

type Product = Awaited<ReturnType<typeof api.boards.searchProducts.query>>[number];
type AiImage = Awaited<ReturnType<typeof api.boards.aiImages.query>>[number];
type Tab = 'catalog' | 'upload' | 'ai';

export interface AddPinDialogProps {
  boardId: string;
  sections: BoardSection[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Un pin nuevo quedó guardado: el editor recarga el tablero. */
  onAdded: () => void;
}

/**
 * "Añadir pin": a) desde el catálogo (busca y guarda), b) subir una imagen de inspiración,
 * c) una imagen generada por la IA (histórico del Finder). Se elige la sección destino.
 */
export function AddPinDialog(props: AddPinDialogProps) {
  const t = useTranslations('boards');
  const sectionSelectId = useId();
  const [tab, setTab] = useState<Tab>('catalog');
  const [sectionId, setSectionId] = useState('');
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [error, setError] = useState<BoardErrorKey | null>(null);

  const [query, setQuery] = useState('');
  const [products, setProducts] = useState<Product[] | null>(null);
  const [aiImages, setAiImages] = useState<AiImage[] | null>(null);

  const upload = useSpacePhotoUpload(boardUploadDeps(props.boardId));
  const pinnedUpload = useRef<string | null>(null);

  const target = sectionId || null;
  const { open, onAdded } = props;

  // Búsqueda en el catálogo con una pequeña espera mientras se escribe.
  useEffect(() => {
    if (!open || tab !== 'catalog') return;
    const timer = setTimeout(() => {
      api.boards.searchProducts
        .query({ query })
        .then(setProducts)
        .catch(() => {
          setProducts([]);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [open, tab, query]);

  useEffect(() => {
    if (!open || tab !== 'ai' || aiImages !== null) return;
    api.boards.aiImages
      .query()
      .then(setAiImages)
      .catch(() => {
        setAiImages([]);
      });
  }, [open, tab, aiImages]);

  // Imagen subida y confirmada → se fija en el tablero.
  const uploaded = upload.state.status === 'success' ? upload.state.photo.id : null;
  useEffect(() => {
    if (!uploaded || pinnedUpload.current === uploaded) return;
    pinnedUpload.current = uploaded;
    api.boards.addPin
      .mutate({ type: 'external_image', imageId: uploaded, sectionId: target })
      .then(() => {
        onAdded();
      })
      .catch((e: unknown) => {
        setError(boardErrorKey(e));
      });
  }, [uploaded, target, onAdded]);

  const savePin = (key: string, input: Parameters<typeof api.boards.addPin.mutate>[0]) => {
    setError(null);
    api.boards.addPin
      .mutate(input)
      .then(() => {
        setSaved((s) => new Set(s).add(key));
        onAdded();
      })
      .catch((e: unknown) => {
        setError(boardErrorKey(e));
      });
  };

  return (
    <Dialog open={open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-2xl" data-testid="board-add-pin-dialog">
        <DialogHeader>
          <DialogTitle>{t('addPinTitle')}</DialogTitle>
          <DialogDescription className="sr-only">{t('addPin')}</DialogDescription>
        </DialogHeader>
        <label htmlFor={sectionSelectId} className="grid gap-1 text-sm font-medium">
          {t('targetSection')}
          <select
            id={sectionSelectId}
            className={inputClassName}
            value={sectionId}
            onChange={(e) => {
              setSectionId(e.target.value);
            }}
            data-testid="board-add-pin-section"
          >
            <option value="">{t('sections.unsectioned')}</option>
            {props.sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {error ? (
          <p role="alert" className="text-sm text-danger-foreground">
            {t(`errors.${error}`)}
          </p>
        ) : null}
        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v as Tab);
          }}
        >
          <TabsList>
            <TabsTrigger value="catalog" data-testid="board-tab-catalog">
              {t('tabs.catalog')}
            </TabsTrigger>
            <TabsTrigger value="upload" data-testid="board-tab-upload">
              {t('tabs.upload')}
            </TabsTrigger>
            <TabsTrigger value="ai" data-testid="board-tab-ai">
              {t('tabs.ai')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="catalog" className="grid gap-3">
            <label className="relative block">
              <span className="sr-only">{t('catalog.search')}</span>
              <Search
                aria-hidden="true"
                className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                className="pl-9"
                value={query}
                placeholder={t('catalog.searchPlaceholder')}
                onChange={(e) => {
                  setQuery(e.target.value);
                }}
                data-testid="board-catalog-search"
              />
            </label>
            {products !== null && products.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('catalog.empty')}</p>
            ) : null}
            <ul className="grid max-h-80 gap-2 overflow-y-auto sm:grid-cols-2">
              {(products ?? []).map((p) => {
                const done = saved.has(`product:${p.id}`);
                return (
                  <li
                    key={p.id}
                    className="flex items-center gap-3 rounded-md border p-2"
                    data-testid="board-catalog-result"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.imageUrl} alt="" className="size-14 rounded object-cover" />
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate text-sm font-medium">{p.name}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {p.manufacturer}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant={done ? 'secondary' : 'primary'}
                      disabled={done}
                      aria-label={`${t('catalog.save')}: ${p.name}`}
                      onClick={() => {
                        savePin(`product:${p.id}`, {
                          type: 'product',
                          boardId: props.boardId,
                          productId: p.id,
                          sectionId: target,
                        });
                      }}
                    >
                      {done ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
                      {done ? t('catalog.saved') : t('catalog.save')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </TabsContent>

          <TabsContent value="upload" className="grid gap-2">
            <p className="text-sm text-muted-foreground">{t('upload.hint')}</p>
            <SpacePhotoUpload
              state={upload.state}
              onSelect={(file) => {
                void upload.select(file);
              }}
              onRetry={() => {
                void upload.retry();
              }}
              onReset={upload.reset}
            />
            {upload.state.status === 'success' ? (
              <p className="text-sm text-success-foreground" role="status">
                {t('upload.added')}
              </p>
            ) : null}
          </TabsContent>

          <TabsContent value="ai" className="grid gap-2">
            {aiImages !== null && aiImages.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('ai.empty')}</p>
            ) : null}
            <ul className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
              {(aiImages ?? []).map((img) => {
                const done = saved.has(`render:${img.renderId}`);
                return (
                  <li key={img.renderId} className="grid gap-1" data-testid="board-ai-result">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={img.viewUrl}
                      alt={t('ai.alt', { product: img.productName })}
                      className="aspect-[4/3] w-full rounded object-cover"
                    />
                    <Button
                      size="sm"
                      variant={done ? 'secondary' : 'primary'}
                      disabled={done}
                      onClick={() => {
                        savePin(`render:${img.renderId}`, {
                          type: 'ai_generation',
                          boardId: props.boardId,
                          renderId: img.renderId,
                          sectionId: target,
                        });
                      }}
                    >
                      {done ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
                      {done ? t('ai.saved') : t('ai.save')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
