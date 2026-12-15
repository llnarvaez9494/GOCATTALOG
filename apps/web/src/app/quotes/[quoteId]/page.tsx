'use client';

import { useParams } from 'next/navigation';

import { AppHeader } from '@/components/app-header';
import { RoleGate } from '@/components/role-gate';

import { QuoteReceipt } from './receipt';

/** Pantalla post-checkout: /quotes/<id> ("¡Cotización Enviada!" o "¡Pago Exitoso!"). */
export default function QuoteReceiptPage() {
  const { quoteId } = useParams<{ quoteId: string }>();
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <RoleGate roles={['designer']} deniedKey="notDesigner">
          <QuoteReceipt key={quoteId} quoteId={quoteId} />
        </RoleGate>
      </main>
    </>
  );
}
