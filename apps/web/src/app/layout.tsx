import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { APP_NAME } from '@gocattalog/domain';

import './globals.css';

export const metadata: Metadata = {
  title: APP_NAME,
  description: 'Catálogos B2B para la industria del mobiliario de oficina (contract furniture).',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="es">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
