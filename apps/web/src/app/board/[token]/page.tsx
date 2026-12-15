import type { Metadata } from 'next';

import { PublicBoardView } from './public-board';

/**
 * Enlace público de un tablero (Prompt 19): sin login. No se indexa y no envía el enlace
 * como Referer (el token es la llave de acceso).
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function PublicBoardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PublicBoardView token={token} />;
}
