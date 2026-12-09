import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';

import { APP_NAME } from '@gocattalog/domain';
import { LOCALE_COOKIE, MESSAGES, resolveLocale } from '@gocattalog/ui';

import { Providers } from './providers';

import './globals.css';

async function requestLocale() {
  return resolveLocale((await cookies()).get(LOCALE_COOKIE)?.value);
}

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return { title: APP_NAME, description: MESSAGES[locale].meta.description };
}

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const locale = await requestLocale();
  return (
    <html lang={locale}>
      <body className="antialiased">
        <Providers locale={locale}>{children}</Providers>
      </body>
    </html>
  );
}
