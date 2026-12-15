'use client';

import { useParams } from 'next/navigation';

import { AppHeader } from '@/components/app-header';
import { RoleGate } from '@/components/role-gate';

import { BoardEditor } from './board-editor';

/** Interior de un tablero del diseñador: /boards/<id>. */
export default function BoardPage() {
  const { boardId } = useParams<{ boardId: string }>();
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <RoleGate roles={['designer']} deniedKey="notDesigner">
          <BoardEditor key={boardId} boardId={boardId} />
        </RoleGate>
      </main>
    </>
  );
}
