// @vitest-environment jsdom
import { MESSAGES } from '@gocattalog/ui/i18n-config';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChatMessage } from './replace-chat';
import { ReplacePanel, type ReplaceData } from './replace-panel';

const start = vi.fn();
const chat = vi.fn();
const chatHistory = vi.fn();
vi.mock('@/lib/trpc', () => ({
  api: {
    finderReplace: {
      start: { mutate: (...a: unknown[]) => start(...a) as unknown },
      get: { query: vi.fn() },
      regenerate: { mutate: vi.fn() },
      save: { mutate: vi.fn() },
      chat: { mutate: (...a: unknown[]) => chat(...a) as unknown },
      chatHistory: { query: (...a: unknown[]) => chatHistory(...a) as unknown },
    },
  },
  trpcErrorOf: (e: unknown) => ({
    code: (e as { code?: string }).code ?? null,
    message: e instanceof Error ? e.message : '',
  }),
}));

const SESSION = '22222222-2222-4222-8222-222222222222';
const render0 = {
  id: '44444444-4444-4444-8444-444444444440',
  attempt: 0,
  status: 'succeeded' as const,
  error: null,
  viewUrl: '/api/space-photos/file?token=render-0',
  width: 1024,
  height: 768,
  savedAt: null,
  createdAt: '2026-12-11T15:00:00.000Z',
  kind: 'replace' as 'replace' | 'chat',
};
const data = (remaining: number, renderPatch: Partial<typeof render0> = {}): ReplaceData => ({
  sessionId: SESSION,
  photoId: '33333333-3333-4333-8333-333333333333',
  objectId: 'ai-1',
  objectLabel: 'task chair',
  product: {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Vela',
    sku: 'MS-VELA',
    manufacturer: 'Meridian',
  },
  premium: false,
  regenerations: { used: 3 - remaining, limit: 3, remaining },
  render: { ...render0, ...renderPatch },
});
const msg = (patch: Partial<ChatMessage>): ChatMessage => ({
  id: crypto.randomUUID(),
  message: 'x',
  intent: null,
  params: null,
  outcome: 'rejected',
  reason: null,
  renderId: null,
  createdAt: '2026-12-11T15:01:00.000Z',
  ...patch,
});

const onBack = vi.fn();
function renderPanel() {
  render(
    <NextIntlClientProvider locale="es" messages={MESSAGES.es}>
      <ReplacePanel
        photoId={SESSION}
        photoUrl="/api/space-photos/file?token=before"
        objectId="ai-1"
        objectName="Silla operativa"
        product={{
          productId: '00000000-0000-4000-8000-000000000001',
          variantId: null,
          name: 'Vela',
        }}
        onBack={onBack}
        onSaved={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
}
const after = () => screen.getByTestId('before-after-after');
const input = () => screen.getByTestId('finder-chat-input');

beforeEach(() => {
  start.mockReset();
  chat.mockReset();
  chatHistory.mockReset().mockResolvedValue([]);
  onBack.mockReset();
});

describe('Chat IA del reemplazo', () => {
  it('debajo de la comparación, con ejemplos que guían; "cambia la tela a gris" actualiza imagen y contador', async () => {
    const user = userEvent.setup();
    start.mockResolvedValue(data(3));
    renderPanel();
    expect(await screen.findByTestId('finder-chat')).toBeInTheDocument();
    expect(input()).toHaveAttribute('placeholder', 'Ej.: Cambia la tela a azul');
    expect(screen.getByTestId('finder-chat-example-size')).toHaveTextContent('Hazla más grande');
    expect(screen.getByTestId('finder-chat-example-remove')).toHaveTextContent('Quita la mesa');
    expect(screen.getByTestId('finder-chat-cost')).toHaveTextContent('quedan 3 de 3');
    // La comparación va antes que el chat (el chat queda debajo de la foto).
    expect(
      screen
        .getByTestId('before-after')
        .compareDocumentPosition(screen.getByTestId('finder-chat')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    chat.mockResolvedValue({
      message: msg({
        message: 'cambia la tela a gris',
        intent: 'change_color',
        params: { intent: 'change_color', color: 'gray', material: 'fabric', shade: null },
        outcome: 'applied',
        renderId: 'r1',
      }),
      action: null,
      session: data(2, {
        id: 'r1',
        attempt: 1,
        kind: 'chat',
        viewUrl: '/api/space-photos/file?token=chat-1',
      }),
    });
    await user.type(input(), 'cambia la tela a gris');
    await user.click(screen.getByTestId('finder-chat-send'));
    expect(chat).toHaveBeenCalledWith({ sessionId: SESSION, message: 'cambia la tela a gris' });
    await waitFor(() => {
      expect(after()).toHaveAttribute('src', '/api/space-photos/file?token=chat-1');
    });
    expect(screen.getByTestId('finder-chat-reply')).toHaveTextContent(
      'Listo: cambié el color a gris (tela).',
    );
    expect(screen.getByTestId('finder-chat-cost')).toHaveTextContent('quedan 2 de 3');
    expect(input()).toHaveValue('');
  });

  it('fuera del set: responde con el mensaje acotado y la imagen no cambia', async () => {
    const user = userEvent.setup();
    start.mockResolvedValue(data(3));
    chat.mockResolvedValue({
      message: msg({ message: 'rediseña la sala en estilo nórdico', reason: 'out_of_scope' }),
      action: null,
      session: data(3),
    });
    renderPanel();
    await user.type(
      await screen.findByTestId('finder-chat-input'),
      'rediseña la sala en estilo nórdico',
    );
    await user.click(screen.getByTestId('finder-chat-send'));
    expect(await screen.findByTestId('finder-chat-reply')).toHaveTextContent(
      'En esta versión solo puedo cambiar color, tamaño, posición o quitar el objeto. Para otra cosa, vuelve al catálogo.',
    );
    expect(after()).toHaveAttribute('src', '/api/space-photos/file?token=render-0');
    expect(screen.getByTestId('finder-chat-cost')).toHaveTextContent('quedan 3 de 3');
  });

  it('con la última regeneración usada el input se bloquea y se ofrece Premium', async () => {
    const user = userEvent.setup();
    start.mockResolvedValue(data(1));
    chat.mockResolvedValue({
      message: msg({
        message: 'hazla más grande',
        intent: 'resize',
        params: { intent: 'resize', size: 'larger' },
        outcome: 'applied',
        renderId: 'r2',
      }),
      action: null,
      session: data(0, {
        id: 'r2',
        attempt: 3,
        kind: 'chat',
        viewUrl: '/api/space-photos/file?token=chat-3',
      }),
    });
    renderPanel();
    await user.click(await screen.findByTestId('finder-chat-example-size'));
    expect(input()).toHaveValue('Hazla más grande');
    await user.click(screen.getByTestId('finder-chat-send'));
    expect(await screen.findByTestId('finder-chat-locked')).toHaveTextContent(
      'Usaste las 3 regeneraciones de este reemplazo',
    );
    expect(input()).toBeDisabled();
    expect(screen.getByTestId('finder-chat-send')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Ver Premium' }));
    expect(await screen.findByTestId('finder-replace-upgrade')).toBeInTheDocument();
  });

  it('si el servidor dice REGENERATION_LIMIT (otra pestaña), bloquea y abre el aviso', async () => {
    const user = userEvent.setup();
    start.mockResolvedValue(data(1));
    chat.mockRejectedValue(Object.assign(new Error('REGENERATION_LIMIT'), { code: 'FORBIDDEN' }));
    renderPanel();
    await user.type(await screen.findByTestId('finder-chat-input'), 'hazla azul');
    await user.click(screen.getByTestId('finder-chat-send'));
    expect(await screen.findByTestId('finder-replace-upgrade')).toBeInTheDocument();
    expect(input()).toBeDisabled();
  });

  it('"muéstrame otra opción" vuelve a los resultados del Finder', async () => {
    const user = userEvent.setup();
    start.mockResolvedValue(data(3));
    chat.mockResolvedValue({
      message: msg({
        message: 'muéstrame otra opción',
        intent: 'other_option',
        params: { intent: 'other_option' },
        outcome: 'navigate',
      }),
      action: 'back_to_results',
      session: data(3),
    });
    renderPanel();
    await user.type(await screen.findByTestId('finder-chat-input'), 'muéstrame otra opción');
    await user.click(screen.getByTestId('finder-chat-send'));
    expect(await screen.findByTestId('finder-chat-reply')).toHaveTextContent(
      'Te llevo de vuelta a los resultados',
    );
    await waitFor(() => {
      expect(onBack).toHaveBeenCalled();
    });
  });
});
