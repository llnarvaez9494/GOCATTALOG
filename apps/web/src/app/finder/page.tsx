'use client';

import { Button, Card, CardContent, Field, Input, SpacePhotoUpload } from '@gocattalog/ui';
import { useSpacePhotoUpload } from '@gocattalog/ui/upload';
import { ArrowRight, Check } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { RoleGate } from '@/components/role-gate';
import { webUploadDeps } from '@/lib/finder';
import { api } from '@/lib/trpc';

type RestoredPhoto = Awaited<ReturnType<typeof api.finder.getPhoto.query>>['photo'];

/**
 * Finder, paso 1 (Prompt 11): el diseñador sube o toma una foto de su espacio de oficina. El
 * proyecto se nombra antes o después de subir. La detección (Prompt 12) aún no existe: el
 * botón "Continuar a detección" queda deshabilitado.
 */
function FinderStart() {
  const t = useTranslations('finder');
  const router = useRouter();
  const [name, setName] = useState('');
  const [savedName, setSavedName] = useState<string | null>(null);
  const [nameStatus, setNameStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [restored, setRestored] = useState<RestoredPhoto | null>(null);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const upload = useSpacePhotoUpload(
    webUploadDeps(() => (name.trim() ? { projectName: name.trim() } : {})),
  );

  // ?photo=<id> en la URL: al recargar, se recupera la vista previa ya subida.
  useEffect(() => {
    const photoId = new URLSearchParams(window.location.search).get('photo');
    if (!photoId) return;
    api.finder.getPhoto
      .query({ photoId })
      .then((r) => {
        setRestored(r.photo);
        setName(r.project.name ?? '');
        setSavedName(r.project.name);
      })
      .catch(() => {
        setRestoreFailed(true);
      });
  }, []);

  const photo = upload.state.status === 'success' ? upload.state.photo : restored;
  const state =
    upload.state.status === 'idle' && restored
      ? { status: 'success' as const, photo: restored }
      : upload.state;

  useEffect(() => {
    if (upload.state.status !== 'success') return;
    const p = upload.state.photo;
    if (name.trim()) setSavedName(name.trim());
    router.replace(`/finder?project=${p.projectId}&photo=${p.id}`);
    // Solo al terminar una subida nueva.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upload.state.status]);

  const saveName = () => {
    if (!photo || !name.trim()) return;
    setNameStatus('saving');
    api.finder.renameProject
      .mutate({ projectId: photo.projectId, name: name.trim() })
      .then((p) => {
        setSavedName(p.name);
        setNameStatus('saved');
      })
      .catch(() => {
        setNameStatus('error');
      });
  };

  const reset = () => {
    upload.reset();
    setRestored(null);
    router.replace('/finder');
  };

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <Card>
        <CardContent className="grid gap-3 pt-6">
          <Field label={t('projectName')} hint={t('projectNameHint')}>
            {(ids) => (
              <Input
                {...ids}
                value={name}
                maxLength={120}
                placeholder={t('projectNamePlaceholder')}
                data-testid="finder-project-name"
                onChange={(e) => {
                  setName(e.target.value);
                  setNameStatus('idle');
                }}
              />
            )}
          </Field>
          {photo ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="sm"
                variant="outline"
                disabled={!name.trim() || name.trim() === savedName || nameStatus === 'saving'}
                onClick={saveName}
              >
                {t('saveName')}
              </Button>
              {nameStatus === 'saved' ? (
                <span
                  className="flex items-center gap-1 text-sm text-success-foreground"
                  role="status"
                >
                  <Check aria-hidden="true" className="size-4" />
                  {t('nameSaved')}
                </span>
              ) : null}
              {nameStatus === 'error' ? (
                <span className="text-sm text-danger-foreground" role="alert">
                  {t('nameError')}
                </span>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {restoreFailed && !photo ? (
        <p className="text-sm text-danger-foreground" role="alert">
          {t('loadError')}
        </p>
      ) : null}

      <SpacePhotoUpload
        state={state}
        onSelect={(file) => {
          setRestored(null);
          void upload.select(file);
        }}
        onRetry={() => {
          void upload.retry();
        }}
        onReset={reset}
      />

      {photo ? (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <p className="text-sm text-muted-foreground">{t('continueSoon')}</p>
          <Button size="lg" disabled data-testid="finder-continue">
            {t('continue')}
            <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export default function FinderPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <RoleGate roles={['designer']} deniedKey="notDesigner">
          <FinderStart />
        </RoleGate>
      </main>
    </>
  );
}
