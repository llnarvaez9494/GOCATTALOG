import {
  NON_RETRYABLE_PHOTO_ERRORS,
  type CreatePhotoUploadInput,
  type PhotoUploadIntent,
  type SpacePhoto,
  type SpacePhotoErrorCode,
} from '@gocattalog/domain';

import { compressSpacePhoto, type CompressedPhoto, type ImageCodec } from './compress';
import { classifySpacePhoto, type PhotoFileLike, type PhotoKind } from './validate';

/**
 * Máquina de estados de la subida de una foto (Prompt 11), igual en web y en móvil:
 * validar → comprimir → pedir URL firmada → PUT con progreso → confirmar. Reintenta sola
 * 2 veces los fallos de red; después queda en `error` y `retry()` retoma desde el paso que
 * falló, reutilizando la foto ya comprimida.
 */
export type UploadStage = 'select' | 'compress' | 'request' | 'upload' | 'confirm';

export type UploadState =
  | { status: 'idle' }
  | { status: 'compressing' }
  | { status: 'requesting' }
  | { status: 'uploading'; loaded: number; total: number }
  | { status: 'confirming' }
  | { status: 'success'; photo: SpacePhoto }
  | { status: 'error'; code: SpacePhotoErrorCode; stage: UploadStage; retryable: boolean };

/** Error con código conocido que lanzan la API y el transporte de cada plataforma. */
export class UploadError extends Error {
  constructor(readonly code: SpacePhotoErrorCode | 'uploadMissing') {
    super(code);
    this.name = 'UploadError';
  }
}

export interface FinderUploadApi {
  createUpload(input: CreatePhotoUploadInput): Promise<PhotoUploadIntent>;
  /** Lanza UploadError('uploadMissing') si el almacenamiento aún no tiene el archivo. */
  confirm(photoId: string): Promise<SpacePhoto>;
}

export interface TransportRequest {
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  body: Blob;
}

/** PUT con progreso. Rechaza solo por fallos de red; un HTTP de error vuelve como `status`. */
export type Transport = (
  request: TransportRequest,
  onProgress: (loaded: number, total: number) => void,
) => Promise<{ status: number }>;

export interface UploadDeps<I extends PhotoFileLike> {
  api: FinderUploadApi;
  codec: ImageCodec<I>;
  transport: Transport;
  /** Proyecto actual (puede cambiar: el diseñador lo nombra antes o después). */
  project: () => { projectId?: string; projectName?: string };
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

/** Esperas entre reintentos automáticos del PUT. */
export const AUTO_RETRY_DELAYS_MS = [500, 1500] as const;

interface Job<I> {
  input: I;
  kind: PhotoKind;
  compressed?: CompressedPhoto;
  intent?: PhotoUploadIntent;
  projectId?: string;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const retryable = (code: SpacePhotoErrorCode) => !NON_RETRYABLE_PHOTO_ERRORS.includes(code);

export interface UploadController<I> {
  getState(): UploadState;
  select(input: I): Promise<void>;
  retry(): Promise<void>;
  reset(): void;
}

export function createUploadController<I extends PhotoFileLike>(
  getDeps: () => UploadDeps<I>,
  onChange: (state: UploadState) => void,
): UploadController<I> {
  let state: UploadState = { status: 'idle' };
  let job: Job<I> | null = null;
  let runId = 0;

  const set = (next: UploadState, id: number) => {
    if (id !== runId) return; // una ejecución vieja (reset o nueva foto) no pisa el estado
    state = next;
    onChange(next);
  };
  const stageOf = (s: UploadState): UploadStage =>
    s.status === 'compressing'
      ? 'compress'
      : s.status === 'requesting'
        ? 'request'
        : s.status === 'uploading'
          ? 'upload'
          : s.status === 'confirming'
            ? 'confirm'
            : 'select';

  async function put(current: Job<I>, intent: PhotoUploadIntent, id: number) {
    const deps = getDeps();
    const sleep = deps.sleep ?? defaultSleep;
    const blob = current.compressed?.blob;
    if (!blob) throw new UploadError('compressFailed');
    let lastError: SpacePhotoErrorCode = 'network';
    for (let attempt = 0; attempt <= AUTO_RETRY_DELAYS_MS.length; attempt++) {
      if (attempt > 0) await sleep(AUTO_RETRY_DELAYS_MS[attempt - 1] ?? 0);
      if (id !== runId) return 'cancelled' as const;
      set({ status: 'uploading', loaded: 0, total: blob.size }, id);
      try {
        const { status } = await deps.transport(
          { url: intent.upload.url, method: 'PUT', headers: intent.upload.headers, body: blob },
          (loaded, total) => {
            set({ status: 'uploading', loaded, total: total || blob.size }, id);
          },
        );
        if (status >= 200 && status < 300) return 'ok' as const;
        if (status === 400 || status === 401 || status === 403) return 'renew' as const;
        if (status === 413) throw new UploadError('tooLarge');
        lastError = 'server';
      } catch (error) {
        if (error instanceof UploadError) throw error;
        lastError = 'network';
      }
    }
    throw new UploadError(lastError);
  }

  async function run(id: number) {
    const current = job;
    if (!current) return;
    const deps = getDeps();
    try {
      if (!current.compressed) {
        set({ status: 'compressing' }, id);
        const result = await compressSpacePhoto(current.input, current.kind, deps.codec);
        if (!result.ok) throw new UploadError(result.error);
        current.compressed = result;
      }
      const { blob, contentType } = current.compressed;
      let renewals = 0;
      let reuploaded = false;
      for (;;) {
        if (id !== runId) return;
        const now = (deps.now ?? (() => new Date()))();
        const intent =
          current.intent && new Date(current.intent.upload.expiresAt) > now
            ? current.intent
            : undefined;
        let active = intent;
        if (!active) {
          set({ status: 'requesting' }, id);
          const project = deps.project();
          const projectId = current.projectId ?? project.projectId;
          active = await deps.api.createUpload({
            ...(projectId
              ? { projectId }
              : project.projectName
                ? { projectName: project.projectName }
                : {}),
            contentType,
            sizeBytes: blob.size,
            originalName: current.input.name.slice(0, 200) || undefined,
          });
          current.intent = active;
          current.projectId = active.projectId;
        }
        const outcome = await put(current, active, id);
        if (outcome === 'cancelled') return;
        if (outcome === 'renew') {
          current.intent = undefined;
          if (++renewals > 1) throw new UploadError('expired');
          continue;
        }
        set({ status: 'confirming' }, id);
        try {
          const photo = await deps.api.confirm(active.photoId);
          set({ status: 'success', photo }, id);
          return;
        } catch (error) {
          if (error instanceof UploadError && error.code === 'uploadMissing' && !reuploaded) {
            reuploaded = true;
            continue;
          }
          throw error;
        }
      }
    } catch (error) {
      const code: SpacePhotoErrorCode =
        error instanceof UploadError
          ? error.code === 'uploadMissing'
            ? 'server'
            : error.code
          : 'network';
      // Un rechazo del servidor invalida la foto: volver a empezar con otra.
      if (code === 'rejected' || code === 'tooLarge') current.compressed = undefined;
      set({ status: 'error', code, stage: stageOf(state), retryable: retryable(code) }, id);
    }
  }

  return {
    getState: () => state,
    async select(input) {
      const id = ++runId;
      const check = classifySpacePhoto(input);
      if (!check.ok) {
        job = null;
        set({ status: 'error', code: check.error, stage: 'select', retryable: false }, id);
        return;
      }
      job = { input, kind: check.kind };
      await run(id);
    },
    async retry() {
      if (state.status !== 'error' || !state.retryable || !job) return;
      await run(++runId);
    },
    reset() {
      runId++;
      job = null;
      state = { status: 'idle' };
      onChange(state);
    },
  };
}

/** Porcentaje entero 0–100 del estado `uploading` (0 en los demás). */
export function uploadPercent(state: UploadState): number {
  if (state.status !== 'uploading' || state.total <= 0) return 0;
  return Math.min(100, Math.round((state.loaded / state.total) * 100));
}

/** ¿Está trabajando (deshabilitar la selección)? */
export const isBusy = (state: UploadState) =>
  state.status === 'compressing' ||
  state.status === 'requesting' ||
  state.status === 'uploading' ||
  state.status === 'confirming';
