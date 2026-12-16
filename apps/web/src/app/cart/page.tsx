'use client';

import { AppHeader } from '@/components/app-header';
import { RoleGate } from '@/components/role-gate';

import { CartView } from './cart-view';

/** Carrito de cotización (Prompt 21). */
export default function CartPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <RoleGate roles={['designer']} deniedKey="notDesigner">
          <CartView />
        </RoleGate>
      </main>
    </>
  );
}
