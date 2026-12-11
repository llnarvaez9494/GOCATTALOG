'use client';

import {
  detectionLabelKey,
  manualBoxAt,
  OFFICE_CATEGORY_CODES,
  type DetectedOfficeObject,
  type OfficeCategoryCode,
  type PhotoDetection,
  type SpacePhoto,
} from '@gocattalog/domain';
import { Button, Card, CardContent, colorForObject, DetectionOverlay } from '@gocattalog/ui';
import { AlertTriangle, Info, Plus, RotateCcw, ScanSearch, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, trpcErrorOf } from '@/lib/trpc';

import { MatchPanel } from './match-panel';
import { SavedRenders } from './saved-renders';

type Phase = 'analyzing' | 'ready' | 'error';
type PanelError = 'timeout' | 'unavailable' | 'provider' | 'rateLimited' | 'network';

/** Cada cuánto se consulta una detección en curso (p. ej. al recargar a mitad). */
const POLL_MS = 1500;

function requestError(error: unknown): PanelError {
  const { code } = trpcErrorOf(error);
  if (code === 'TOO_MANY_REQUESTS') return 'rateLimited';
  return code ? 'provider' : 'network';
}

export interface DetectionPanelProps {
  photo: SpacePhoto;
  /** Resultado guardado (al recargar): si existe no se vuelve a procesar. */
  initial: PhotoDetection | null;
  onChooseAnother: () => void;
}

/**
 * Finder, paso 2 (Prompt 12): detecta el mobiliario de la foto y lo muestra como puntos
 * interactivos. La llamada a la IA es asíncrona: la página sigue usable mientras se ve
 * "Analizando espacio…"; si el diseñador recarga a mitad, se sondea el estado guardado.
 */
export function DetectionPanel({ photo, initial, onChooseAnother }: DetectionPanelProps) {
  const t = useTranslations('finder.detection');
  const [phase, setPhase] = useState<Phase>('analyzing');
  const [detection, setDetection] = useState<PhotoDetection | null>(initial);
  const [error, setError] = useState<PanelError | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [category, setCategory] = useState<OfficeCategoryCode>('task_seating');
  const [saveError, setSaveError] = useState(false);
  const [savedVersion, setSavedVersion] = useState(0);
  const poll = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const apply = useCallback((d: PhotoDetection) => {
    setDetection(d);
    if (d.status === 'running') {
      setPhase('analyzing');
      poll.current = setTimeout(() => {
        api.finder.getDetection
          .query({ photoId: photo.id })
          .then((next) => {
            if (alive.current) apply(next);
          })
          .catch((e: unknown) => {
            if (!alive.current) return;
            setError(requestError(e));
            setPhase('error');
          });
      }, POLL_MS);
      return;
    }
    if (d.status === 'failed') {
      setError(d.error ?? 'provider');
      setPhase('error');
      return;
    }
    setError(null);
    setPhase('ready');
    // `apply` se llama a sí misma al sondear; photo.id no cambia durante la vida del panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = useCallback(
    (force: boolean) => {
      setPhase('analyzing');
      setError(null);
      setSelectedId(null);
      setAdding(false);
      api.finder.startDetection
        .mutate({ photoId: photo.id, ...(force ? { force: true } : {}) })
        .then((d) => {
          if (alive.current) apply(d);
        })
        .catch((e: unknown) => {
          if (!alive.current) return;
          setError(requestError(e));
          setPhase('error');
        });
    },
    [apply, photo.id],
  );

  useEffect(() => {
    alive.current = true;
    if (initial && (initial.status === 'succeeded' || initial.status === 'running')) {
      apply(initial);
    } else {
      start(false);
    }
    return () => {
      alive.current = false;
      if (poll.current) clearTimeout(poll.current);
    };
    // Solo al montar: el panel vive mientras la foto no cambie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const objects = detection?.objects ?? [];

  const nameOf = (o: DetectedOfficeObject) => {
    const key = `labels.${detectionLabelKey(o.label)}`;
    if (o.source === 'ai' && t.has(key)) return t(key);
    if (o.category) return t(`categories.${o.category}`);
    return o.label;
  };
  const describe = (o: DetectedOfficeObject) =>
    o.confidence === null
      ? t('manual', { label: nameOf(o) })
      : t('describe', { label: nameOf(o), confidence: Math.round(o.confidence * 100) });

  const place = (cx: number, cy: number) => {
    setAdding(false);
    setSaveError(false);
    api.finder.addManualObject
      .mutate({ photoId: photo.id, box: manualBoxAt(cx, cy), category })
      .then((r) => {
        setDetection(r.detection);
        setSelectedId(r.object.id);
      })
      .catch(() => {
        setSaveError(true);
      });
  };

  const remove = (id: string) => {
    setSaveError(false);
    api.finder.removeObject
      .mutate({ photoId: photo.id, objectId: id })
      .then((d) => {
        setDetection(d);
        setSelectedId(null);
      })
      .catch(() => {
        setSaveError(true);
      });
  };

  const selected = objects.find((o) => o.id === selectedId) ?? null;
  const analyzing = phase === 'analyzing';
  const empty = phase === 'ready' && objects.length === 0;

  return (
    <section
      className="grid gap-4"
      aria-labelledby="finder-detection-title"
      data-testid="finder-detection"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="finder-detection-title" className="text-xl font-semibold">
            {t('title')}
          </h2>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {analyzing
              ? t('analyzingHint')
              : phase === 'ready'
                ? `${t('count', { count: objects.length })}${objects.length > 0 ? ` · ${t('selectHint')}` : ''}`
                : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {phase === 'ready' ? (
            adding ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setAdding(false);
                }}
              >
                <X aria-hidden="true" />
                {t('cancelAdd')}
              </Button>
            ) : (
              <>
                <label className="sr-only" htmlFor="finder-new-point-category">
                  {t('categoryLabel')}
                </label>
                <select
                  id="finder-new-point-category"
                  data-testid="finder-point-category"
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value as OfficeCategoryCode);
                  }}
                  className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                >
                  {OFFICE_CATEGORY_CODES.map((c) => (
                    <option key={c} value={c}>
                      {t(`categories.${c}`)}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  data-testid="finder-add-point"
                  onClick={() => {
                    setSelectedId(null);
                    setAdding(true);
                  }}
                >
                  <Plus aria-hidden="true" />
                  {t('addPoint')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    start(true);
                  }}
                >
                  <ScanSearch aria-hidden="true" />
                  {t('redo')}
                </Button>
              </>
            )
          ) : null}
        </div>
      </div>

      {detection?.vocabulary === 'generic' && phase === 'ready' ? (
        <p
          className="flex items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground"
          role="note"
        >
          <Info aria-hidden="true" className="size-4 shrink-0" />
          {t('genericNotice')}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <DetectionOverlay
          src={photo.viewUrl}
          alt={t('title')}
          objects={phase === 'ready' ? objects : []}
          selectedId={selectedId}
          onSelect={setSelectedId}
          describe={describe}
          analyzing={analyzing}
          adding={adding}
          onPlace={place}
        />

        <div className="grid content-start gap-3">
          {phase === 'error' && error ? (
            <Card className="border-danger/40">
              <CardContent
                className="grid gap-3 pt-6"
                role="alert"
                data-testid="finder-detection-error"
              >
                <p className="flex items-start gap-2 text-sm">
                  <AlertTriangle
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0 text-danger-foreground"
                  />
                  {t(`errors.${error}`)}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      start(true);
                    }}
                  >
                    <RotateCcw aria-hidden="true" />
                    {t('retry')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={onChooseAnother}>
                    {t('chooseAnother')}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {empty ? (
            <Card>
              <CardContent
                className="grid gap-3 pt-6"
                role="status"
                data-testid="finder-detection-empty"
              >
                <p className="text-sm">{t('empty')}</p>
                <Button size="sm" variant="outline" onClick={onChooseAnother}>
                  {t('chooseAnother')}
                </Button>
              </CardContent>
            </Card>
          ) : null}

          {phase === 'ready' && objects.length > 0 ? (
            <ol className="grid gap-1" aria-label={t('count', { count: objects.length })}>
              {objects.map((o, i) => (
                <li key={o.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(o.id === selectedId ? null : o.id);
                    }}
                    aria-pressed={o.id === selectedId}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted aria-pressed:bg-muted"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                      style={{ backgroundColor: colorForObject(o) }}
                    >
                      {o.source === 'manual' ? '+' : i + 1}
                    </span>
                    <span className="truncate">{describe(o)}</span>
                  </button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`${t('remove')}: ${describe(o)}`}
                    onClick={() => {
                      remove(o.id);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ol>
          ) : null}

          {saveError ? (
            <p className="text-sm text-danger-foreground" role="alert">
              {t('saveError')}
            </p>
          ) : null}
          {phase === 'ready' && objects.length > 0 && !selected ? (
            <p className="text-xs text-muted-foreground">{t('nextSoon')}</p>
          ) : null}
        </div>
      </div>

      {phase === 'ready' && selected ? (
        // key: cambiar de objeto reinicia la búsqueda (recorte, vector y filtros nuevos).
        <MatchPanel
          key={selected.id}
          photoId={photo.id}
          photoUrl={photo.viewUrl}
          object={selected}
          objectName={nameOf(selected)}
          onClose={() => {
            setSelectedId(null);
          }}
          onRenderSaved={() => {
            setSavedVersion((v) => v + 1);
          }}
        />
      ) : null}

      <SavedRenders projectId={photo.projectId} version={savedVersion} />
    </section>
  );
}
