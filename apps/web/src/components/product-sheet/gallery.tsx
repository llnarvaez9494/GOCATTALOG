'use client';

import type { ProductDimensions } from '@gocattalog/domain';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@gocattalog/ui';
import { Box, Images, ImageOff, PlayCircle, Ruler, Sofa } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useState, type MouseEvent, type ReactNode } from 'react';

import { TechnicalDrawing } from './technical-drawing';

const Viewer3D = dynamic(() => import('./viewer-3d'), {
  ssr: false,
  loading: () => <div className="size-full animate-pulse bg-muted" />,
});

export type GalleryItemKind = 'photo' | 'ambient' | 'video' | 'drawing' | 'model3d';
export interface GalleryItem {
  kind: GalleryItemKind;
  /** null = pendiente (no hay archivo): se muestra el estado vacío de ese tipo. */
  url: string | null;
  /** Vista grande personalizada (p. ej. la foto con la tela COM aplicada, Prompt 17). */
  render?: ReactNode;
}

export interface ProductGalleryProps {
  name: string;
  category: string;
  items: GalleryItem[];
  dimensions: ProductDimensions | null;
  model3dUrl: string | null;
}

const ICONS = { photo: Sofa, ambient: Images, video: PlayCircle, drawing: Ruler, model3d: Box };

/**
 * Galería de la ficha (Prompt 13): imagen principal con zoom al pasar el mouse, miniaturas
 * (foto, ambiente, video, dibujo técnico, vista 3D) y botones flotantes "Ver en 3D" y "Todas
 * las fotos". Clic en una miniatura cambia la vista principal.
 */
export function ProductGallery({
  name,
  category,
  items,
  dimensions,
  model3dUrl,
}: ProductGalleryProps) {
  const t = useTranslations('productSheet.gallery');
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const [open3d, setOpen3d] = useState(false);
  const [openAll, setOpenAll] = useState(false);
  // Al cambiar la configuración (otra foto de variante) se vuelve a mostrar la foto.
  const photoKey = `${items[0]?.url ?? ''}|${items[0]?.render ? 'custom' : ''}`;
  const [shownPhotoKey, setShownPhotoKey] = useState(photoKey);
  if (shownPhotoKey !== photoKey) {
    setShownPhotoKey(photoKey);
    setActive(0);
  }
  const current = items[active] ?? items[0];

  const drawingLabels = {
    front: t('front'),
    side: t('side'),
    width: t('width'),
    depth: t('depth'),
    height: t('height'),
    seat: t('seat'),
  };

  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setZoom({
      x: ((e.clientX - r.left) / r.width) * 100,
      y: ((e.clientY - r.top) / r.height) * 100,
    });
  };

  const renderImage = (item: GalleryItem, large: boolean) => {
    if (item.render && large) return item.render;
    if (item.kind === 'drawing') {
      return dimensions ? (
        <TechnicalDrawing
          dimensions={dimensions}
          labels={drawingLabels}
          className="size-full p-4 text-foreground"
        />
      ) : (
        <Placeholder kind="drawing" text={t('pending.drawing')} />
      );
    }
    if (item.kind === 'model3d') {
      return large ? (
        <div className="size-full">
          <Viewer3D modelUrl={model3dUrl} dimensions={dimensions} category={category} />
        </div>
      ) : (
        <Placeholder kind="model3d" text={t('kind.model3d')} />
      );
    }
    if (item.kind === 'video') {
      if (!item.url) return <Placeholder kind="video" text={t('pending.video')} />;
      return large ? (
        <video src={item.url} controls className="size-full object-contain" />
      ) : (
        <Placeholder kind="video" text={t('kind.video')} />
      );
    }
    const key = `${item.kind}:${item.url ?? ''}`;
    if (!item.url || broken[key]) {
      return (
        <Placeholder
          kind={item.kind}
          text={item.url ? t('unavailable') : t(`pending.${item.kind}`)}
        />
      );
    }
    return (
      // eslint-disable-next-line @next/next/no-img-element -- archivos del fabricante (dominio externo)
      <img
        src={item.url}
        alt={`${name} — ${t(`kind.${item.kind}`)}`}
        className="size-full object-contain"
        data-testid={item.kind === 'photo' ? 'gallery-photo' : undefined}
        onError={() => {
          setBroken((b) => ({ ...b, [key]: true }));
        }}
        draggable={false}
      />
    );
  };

  const zoomable =
    current &&
    (current.kind === 'photo' || current.kind === 'ambient') &&
    current.url &&
    !broken[`${current.kind}:${current.url}`];

  return (
    <div className="grid gap-3" data-testid="product-gallery">
      <div
        className="relative aspect-[4/3] overflow-hidden rounded-lg border bg-muted/40"
        onMouseMove={zoomable ? onMove : undefined}
        onMouseLeave={() => {
          setZoom(null);
        }}
        data-testid="gallery-main"
        data-kind={current?.kind}
      >
        <div
          className="size-full transition-transform duration-150"
          style={
            zoomable && zoom
              ? { transform: 'scale(2)', transformOrigin: `${String(zoom.x)}% ${String(zoom.y)}%` }
              : undefined
          }
          data-zoomed={zoomable && zoom ? 'true' : 'false'}
        >
          {current ? renderImage(current, true) : null}
        </div>
        <div className="absolute bottom-3 right-3 flex flex-wrap justify-end gap-2">
          <Button
            size="sm"
            variant="secondary"
            className="shadow"
            onClick={() => {
              setOpen3d(true);
            }}
            data-testid="open-3d"
          >
            <Box aria-hidden="true" />
            {t('view3d')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="shadow"
            onClick={() => {
              setOpenAll(true);
            }}
          >
            <Images aria-hidden="true" />
            {t('allPhotos')}
          </Button>
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label={t('thumbnails')}>
        {items.map((item, i) => {
          const Icon = ICONS[item.kind];
          return (
            <button
              key={item.kind}
              type="button"
              role="tab"
              aria-selected={i === active}
              data-testid={`thumb-${item.kind}`}
              onClick={() => {
                setActive(i);
                setZoom(null);
              }}
              className="flex w-20 shrink-0 flex-col items-center gap-1 rounded-md border p-1 text-[11px] text-muted-foreground aria-selected:border-primary aria-selected:text-foreground"
            >
              <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded bg-muted/50">
                {(item.kind === 'photo' || item.kind === 'ambient') &&
                item.url &&
                !broken[`${item.kind}:${item.url}`] ? (
                  // eslint-disable-next-line @next/next/no-img-element -- miniatura del fabricante
                  <img
                    src={item.url}
                    alt=""
                    className="size-full object-cover"
                    onError={() => {
                      setBroken((b) => ({ ...b, [`${item.kind}:${item.url ?? ''}`]: true }));
                    }}
                  />
                ) : (
                  <Icon aria-hidden="true" className="size-6" />
                )}
              </span>
              {t(`kind.${item.kind}`)}
            </button>
          );
        })}
      </div>

      <Dialog open={open3d} onOpenChange={setOpen3d}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t('view3dTitle', { name })}</DialogTitle>
            <DialogDescription>
              {model3dUrl ? t('model3dHint') : t('schematicHint')}
            </DialogDescription>
          </DialogHeader>
          <div
            className="aspect-[4/3] overflow-hidden rounded-md border"
            data-testid="viewer-3d-modal"
          >
            {open3d ? (
              <Viewer3D modelUrl={model3dUrl} dimensions={dimensions} category={category} />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={openAll} onOpenChange={setOpenAll}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{t('allPhotosTitle', { name })}</DialogTitle>
            <DialogDescription>{t('allPhotosHint')}</DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[70vh] gap-3 overflow-y-auto sm:grid-cols-2">
            {items
              .filter((item) => item.kind !== 'model3d')
              .map((item) => (
                <figure key={item.kind} className="grid gap-1">
                  <div className="aspect-[4/3] overflow-hidden rounded-md border bg-muted/40">
                    {renderImage(item, true)}
                  </div>
                  <figcaption className="text-xs text-muted-foreground">
                    {t(`kind.${item.kind}`)}
                  </figcaption>
                </figure>
              ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Placeholder({ kind, text }: { kind: GalleryItemKind; text: string }) {
  const Icon = kind === 'photo' ? ImageOff : ICONS[kind];
  return (
    <div className="flex size-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
      <Icon aria-hidden="true" className="size-10" />
      {text}
    </div>
  );
}
