'use client';

import { Camera, CheckCircle2, ImageUp, Loader2, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type DragEvent } from 'react';

import { SPACE_PHOTO_MAX_BYTES } from '@gocattalog/domain';

import { cn } from '../lib/cn';
import { isBusy, SPACE_PHOTO_ACCEPT, uploadPercent, type UploadState } from '../upload';
import { Button } from './button';

export interface SpacePhotoUploadProps {
  state: UploadState;
  /** El diseñador eligió o tomó una foto. */
  onSelect: (file: File) => void;
  onRetry: () => void;
  /** Volver al estado vacío para elegir otra foto. */
  onReset: () => void;
  className?: string;
}

const MAX_MB = SPACE_PHOTO_MAX_BYTES / (1024 * 1024);
/** 2,2 MB · 0,04 MB: con dos decimales por debajo de 1 MB (nunca "0.0 MB"). */
const formatMb = (bytes: number) => {
  const mb = bytes / (1024 * 1024);
  return mb.toFixed(mb < 1 ? 2 : 1);
};

/**
 * Subida de la foto del espacio de oficina (Finder, Prompt 11). Controlado: el estado lo lleva
 * `useSpacePhotoUpload`. Estados: vacío (zona grande para soltar + "Subir foto" / "Tomar
 * foto"), cargando (comprimiendo, barra de progreso), error (mensaje claro + reintentar) y
 * éxito (vista previa grande).
 */
export function SpacePhotoUpload({
  state,
  onSelect,
  onRetry,
  onReset,
  className,
}: SpacePhotoUploadProps) {
  const t = useTranslations('finder');
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const busy = isBusy(state);

  const pick = (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = '';
    if (cameraInput.current) cameraInput.current.value = '';
    if (file && !busy) onSelect(file);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    pick(event.dataTransfer.files[0]);
  };

  const tipId = `${id}-tip`;
  const statusId = `${id}-status`;

  if (state.status === 'success') {
    return (
      <section
        data-slot="space-photo-upload"
        data-state="success"
        className={cn('grid gap-4', className)}
      >
        <div className="overflow-hidden rounded-lg border bg-muted">
          <img
            src={state.photo.viewUrl}
            alt={t('previewAlt')}
            className="max-h-[32rem] w-full object-contain"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm font-medium" role="status">
            <CheckCircle2 aria-hidden="true" className="size-5 text-success-foreground" />
            {state.photo.width && state.photo.height
              ? t('state.successSize', {
                  width: state.photo.width,
                  height: state.photo.height,
                  sizeMb: formatMb(state.photo.sizeBytes),
                })
              : t('state.success')}
          </p>
          <Button variant="outline" onClick={onReset}>
            <RotateCcw aria-hidden="true" />
            {t('replace')}
          </Button>
        </div>
      </section>
    );
  }

  const percent = uploadPercent(state);

  return (
    <section
      data-slot="space-photo-upload"
      data-state={state.status}
      className={cn('grid gap-3', className)}
    >
      <div
        role="group"
        aria-label={t('dropzoneLabel')}
        aria-describedby={`${tipId} ${statusId}`}
        aria-busy={busy}
        onDragOver={(event) => {
          event.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragLeave={() => {
          setDragging(false);
        }}
        onDrop={onDrop}
        className={cn(
          'flex min-h-72 flex-col items-center justify-center gap-5 rounded-xl border-2 border-dashed p-6 text-center transition-colors',
          dragging ? 'border-primary bg-secondary' : 'border-border bg-muted/40',
        )}
      >
        {busy ? (
          <div className="grid w-full max-w-md justify-items-center gap-3">
            <Loader2 aria-hidden="true" className="size-10 animate-spin text-primary" />
            <p className="text-sm font-medium">
              {state.status === 'uploading'
                ? t('state.uploading', { percent })
                : t(`state.${state.status}`)}
            </p>
            <div
              role="progressbar"
              aria-label={t('progressLabel')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={state.status === 'uploading' ? percent : undefined}
              className="h-2 w-full overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn(
                  'h-full rounded-full bg-primary transition-[width]',
                  state.status !== 'uploading' && 'w-1/3 animate-pulse',
                )}
                style={state.status === 'uploading' ? { width: `${String(percent)}%` } : undefined}
              />
            </div>
          </div>
        ) : (
          <>
            <span className="flex size-16 items-center justify-center rounded-full bg-primary/10 text-primary">
              <ImageUp aria-hidden="true" className="size-8" />
            </span>
            <div className="grid max-w-xl gap-2">
              <p id={tipId} className="text-base font-medium">
                {dragging ? t('dropHere') : t('tip')}
              </p>
              <p className="text-sm text-muted-foreground">{t('hint', { maxMb: MAX_MB })}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-3">
              <Button size="lg" onClick={() => fileInput.current?.click()}>
                <ImageUp aria-hidden="true" />
                {t('uploadPhoto')}
              </Button>
              <Button size="lg" variant="outline" onClick={() => cameraInput.current?.click()}>
                <Camera aria-hidden="true" />
                {t('takePhoto')}
              </Button>
            </div>
          </>
        )}
      </div>

      <div id={statusId} aria-live="polite">
        {state.status === 'error' ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/40 bg-danger/10 p-3"
          >
            <p className="text-sm font-medium text-danger-foreground">
              {t(`errors.${state.code}`, { maxMb: MAX_MB })}
            </p>
            <div className="flex gap-2">
              {state.retryable ? (
                <Button size="sm" onClick={onRetry}>
                  <RotateCcw aria-hidden="true" />
                  {t('retry')}
                </Button>
              ) : null}
              <Button size="sm" variant="outline" onClick={onReset}>
                {t('chooseAnother')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Inputs nativos ocultos: los botones visibles los disparan. */}
      <input
        ref={fileInput}
        type="file"
        accept={SPACE_PHOTO_ACCEPT}
        tabIndex={-1}
        aria-label={t('uploadPhoto')}
        className="sr-only"
        disabled={busy}
        data-testid="space-photo-file"
        onChange={(e) => {
          pick(e.target.files?.[0]);
        }}
      />
      <input
        ref={cameraInput}
        type="file"
        accept={SPACE_PHOTO_ACCEPT}
        capture="environment"
        tabIndex={-1}
        aria-label={t('takePhoto')}
        className="sr-only"
        disabled={busy}
        data-testid="space-photo-camera"
        onChange={(e) => {
          pick(e.target.files?.[0]);
        }}
      />
    </section>
  );
}
