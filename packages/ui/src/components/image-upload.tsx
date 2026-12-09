'use client';

import { Camera, ImageUp, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type DragEvent } from 'react';

import { cn } from '../lib/cn';
import { Button } from './button';

export const IMAGE_UPLOAD_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export type ImageUploadError = 'unsupported' | 'tooLarge';

export function validateImageFile(file: File, maxSizeMb: number): ImageUploadError | null {
  if (!(IMAGE_UPLOAD_TYPES as readonly string[]).includes(file.type)) return 'unsupported';
  if (file.size > maxSizeMb * 1024 * 1024) return 'tooLarge';
  return null;
}

export interface ImageUploadProps {
  /** Recibe el archivo válido, o null al quitarlo. */
  onChange: (file: File | null) => void;
  maxSizeMb?: number;
  /** Cámara a usar en móvil ("Tomar foto"). */
  capture?: 'environment' | 'user';
  label?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Subida de imagen del Finder: arrastrar y soltar, elegir archivo o tomar foto (en móvil abre
 * la cámara vía `capture`). Valida tipo y tamaño en el cliente; la validación definitiva la
 * hará el servidor cuando exista el endpoint de subida.
 */
export function ImageUpload({
  onChange,
  maxSizeMb = 10,
  capture = 'environment',
  label,
  disabled = false,
  className,
}: ImageUploadProps) {
  const t = useTranslations('upload');
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<ImageUploadError | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== 'function') {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const accept = (candidate: File | undefined) => {
    if (!candidate) return;
    const problem = validateImageFile(candidate, maxSizeMb);
    setError(problem);
    if (problem) return;
    setFile(candidate);
    onChange(candidate);
  };

  const clear = () => {
    setFile(null);
    setError(null);
    onChange(null);
    if (fileInput.current) fileInput.current.value = '';
    if (cameraInput.current) cameraInput.current.value = '';
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (!disabled) accept(event.dataTransfer.files[0]);
  };

  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const types = IMAGE_UPLOAD_TYPES.join(',');

  return (
    <div data-slot="image-upload" className={cn('grid gap-2', className)}>
      <p id={`${id}-label`} className="text-sm font-medium">
        {label ?? t('label')}
      </p>
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        aria-describedby={error ? `${hintId} ${errorId}` : hintId}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => {
          setDragging(false);
        }}
        onDrop={onDrop}
        className={cn(
          'grid gap-3 rounded-lg border-2 border-dashed p-4 sm:grid-cols-[8rem_1fr] sm:items-center',
          dragging ? 'border-primary bg-secondary' : 'border-border',
          disabled && 'opacity-50',
        )}
      >
        <div className="flex aspect-square w-full max-w-40 items-center justify-center overflow-hidden rounded-md bg-muted sm:w-32">
          {preview ? (
            <img src={preview} alt={t('previewAlt')} className="size-full object-cover" />
          ) : (
            <ImageUp aria-hidden="true" className="size-8 text-muted-foreground" />
          )}
        </div>

        <div className="grid gap-3">
          <p id={hintId} className="text-sm text-muted-foreground">
            {dragging ? t('dropHere') : t('hint', { maxMb: maxSizeMb })}
          </p>
          {file ? (
            <p className="truncate text-sm" aria-live="polite">
              {t('selected', { name: file.name })}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => fileInput.current?.click()}
            >
              <ImageUp aria-hidden="true" />
              {t('chooseFile')}
            </Button>
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => cameraInput.current?.click()}
            >
              <Camera aria-hidden="true" />
              {t('takePhoto')}
            </Button>
            {file ? (
              <Button variant="ghost" onClick={clear}>
                <Trash2 aria-hidden="true" />
                {t('remove')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-sm font-medium text-danger-foreground">
          {t(`errors.${error}`, { maxMb: maxSizeMb })}
        </p>
      ) : null}

      {/* Inputs nativos ocultos: los botones visibles los disparan (accesibles por teclado). */}
      <input
        ref={fileInput}
        type="file"
        accept={types}
        tabIndex={-1}
        aria-label={t('chooseFile')}
        className="sr-only"
        disabled={disabled}
        onChange={(e) => {
          accept(e.target.files?.[0]);
        }}
      />
      <input
        ref={cameraInput}
        type="file"
        accept={types}
        capture={capture}
        tabIndex={-1}
        aria-label={t('takePhoto')}
        className="sr-only"
        disabled={disabled}
        onChange={(e) => {
          accept(e.target.files?.[0]);
        }}
      />
    </div>
  );
}
