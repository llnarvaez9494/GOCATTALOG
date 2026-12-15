'use client';

import { AppHeader } from '@/components/app-header';
import { RoleGate } from '@/components/role-gate';

import { BoardsGrid } from './boards-grid';

/** Project Boards (Prompt 19): tableros del diseñador. */
export default function BoardsPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <RoleGate roles={['designer']} deniedKey="notDesigner">
          <BoardsGrid />
        </RoleGate>
      </main>
    </>
  );
}
