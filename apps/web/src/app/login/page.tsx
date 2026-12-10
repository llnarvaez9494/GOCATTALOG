'use client';

import { emailSchema } from '@gocattalog/domain';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  Field,
  Input,
} from '@gocattalog/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type SyntheticEvent } from 'react';

import { AppHeader } from '@/components/app-header';
import { homeFor, useSession } from '@/lib/session';
import { trpcErrorOf } from '@/lib/trpc';

/** `?next=/ruta` interna (p. ej. una invitación). Nunca otra origen ni `//host`. */
function nextPath(): string | null {
  const next = new URLSearchParams(window.location.search).get('next');
  return next && /^\/(?![/\\])/.test(next) ? next : null;
}

export default function LoginPage() {
  const t = useTranslations('auth');
  const router = useRouter();
  const session = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Con sesión abierta no tiene sentido el formulario: a su pantalla (wizard o panel).
  useEffect(() => {
    if (session.status === 'authenticated' && session.me)
      router.replace(nextPath() ?? homeFor(session.me));
  }, [session.status, session.me, router]);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setError(null);
    if (!emailSchema.safeParse(email).success || password.length === 0) {
      setError(t('invalidCredentials'));
      return;
    }
    setBusy(true);
    try {
      const me = await session.signIn(email, password);
      router.replace(nextPath() ?? homeFor(me));
    } catch (e) {
      const { code, message } = trpcErrorOf(e);
      setError(
        message.startsWith('EMAIL_NOT_VERIFIED')
          ? t('emailNotVerified')
          : code === 'TOO_MANY_REQUESTS'
            ? t('rateLimited')
            : code === 'UNAUTHORIZED'
              ? t('invalidCredentials')
              : t('genericError'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <AppHeader />
      <main className="mx-auto grid max-w-md gap-4 px-4 py-10 sm:px-6">
        <Card>
          <CardHeader>
            <h1 className="text-base leading-tight font-semibold">{t('signInTitle')}</h1>
            <CardDescription>{t('signInDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4" onSubmit={(e) => void submit(e)} noValidate>
              <Field label={t('email')}>
                {(ids) => (
                  <Input
                    {...ids}
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                    }}
                  />
                )}
              </Field>
              <Field label={t('password')} error={error}>
                {(ids) => (
                  <Input
                    {...ids}
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                    }}
                  />
                )}
              </Field>
              <Button type="submit" disabled={busy}>
                {busy ? t('signingIn') : t('submit')}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </>
  );
}
