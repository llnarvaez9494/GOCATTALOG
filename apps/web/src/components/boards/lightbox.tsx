'use client';

import { Dialog, DialogContent, DialogTitle } from '@gocattalog/ui';

/** Imagen en grande (pines de IA e imágenes subidas). Esc o la X la cierran. */
export function Lightbox({
  image,
  onClose,
}: {
  image: { src: string; title: string } | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={image !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {image ? (
        <DialogContent className="sm:max-w-4xl" data-testid="board-lightbox">
          <DialogTitle className="pr-8 text-base">{image.title}</DialogTitle>
          {/* URLs firmadas del bucket privado: <img> simple (sin optimizador de Next). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image.src}
            alt={image.title}
            className="max-h-[75dvh] w-full rounded-md object-contain"
          />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
