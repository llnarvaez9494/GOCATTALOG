'use client';

import { ErrorState, Skeleton } from '@gocattalog/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ManufacturerGate } from '@/components/manufacturer-gate';
import { api } from '@/lib/trpc';

import { OnboardingWizard, type OnboardingState } from './wizard';

function OnboardingLoader() {
  const t = useTranslations('app');
  const router = useRouter();
  const [state, setState] = useState<OnboardingState | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    api.onboarding.state
      .query()
      .then((s) => {
        // Terminado: al panel, salvo que se pida revisar (?review=1).
        const review = new URLSearchParams(window.location.search).has('review');
        if (s.completedAt && !review) router.replace('/dashboard');
        else setState(s);
      })
      .catch(() => {
        setFailed(true);
      });
  }, [router]);

  useEffect(load, [load]);

  if (failed) return <ErrorState title={t('loadError')} onRetry={load} />;
  if (!state) return <Skeleton className="h-96 w-full" />;
  return <OnboardingWizard initial={state} />;
}

export default function OnboardingPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <ManufacturerGate>
          <OnboardingLoader />
        </ManufacturerGate>
      </main>
    </>
  );
}
