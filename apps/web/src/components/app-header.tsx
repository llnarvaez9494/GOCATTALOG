'use client';

import { BrandLogo, Button, LocaleSwitcher } from '@gocattalog/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { useSession } from '@/lib/session';

/** Cabecera de las pantallas con sesión: logo del tenant (su marca), idioma y salir. */
export function AppHeader() {
  const t = useTranslations('auth');
  const router = useRouter();
  const { signOut, me } = useSession();
  return (
    <header className="border-b bg-background">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <BrandLogo />
        <div className="flex items-center gap-3">
          <LocaleSwitcher />
          {me ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void signOut().then(() => {
                  router.push('/login');
                });
              }}
            >
              {t('signOut')}
            </Button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
