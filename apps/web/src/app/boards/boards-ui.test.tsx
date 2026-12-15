// @vitest-environment jsdom
import { MESSAGES } from '@gocattalog/ui/i18n-config';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PublicBoardView } from '../board/[token]/public-board';
import { BoardEditor } from './[boardId]/board-editor';
import type { BoardView } from './[boardId]/pin-card';
import { BoardsGrid } from './boards-grid';

const { push, m, q } = vi.hoisted(() => {
  const m = {
    list: vi.fn(),
    create: vi.fn(),
    get: vi.fn(),
    reorderPins: vi.fn(),
    movePin: vi.fn(),
    deletePin: vi.fn(),
    searchProducts: vi.fn(),
    addPin: vi.fn(),
    publicView: vi.fn(),
  };
  const q = (fn: (...a: unknown[]) => unknown) => ({
    query: (...a: unknown[]) => fn(...a),
    mutate: (...a: unknown[]) => fn(...a),
  });
  return { push: vi.fn(), m, q };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

vi.mock('@/lib/trpc', () => ({
  api: {
    boards: {
      list: q((...a) => m.list(...a)),
      create: q((...a) => m.create(...a)),
      get: q((...a) => m.get(...a)),
      reorderPins: q((...a) => m.reorderPins(...a)),
      movePin: q((...a) => m.movePin(...a)),
      deletePin: q((...a) => m.deletePin(...a)),
      searchProducts: q((...a) => m.searchProducts(...a)),
      aiImages: q(() => Promise.resolve([])),
      addPin: q((...a) => m.addPin(...a)),
      publicView: q((...a) => m.publicView(...a)),
      publicLike: q(() => Promise.resolve({ likes: 1, liked: true })),
      setVisibility: q(() => Promise.resolve({})),
      regenerateShareLink: q(() => Promise.resolve({})),
      setCover: q(() => Promise.resolve({})),
      createSection: q(() => Promise.resolve({})),
      renameSection: q(() => Promise.resolve({})),
      deleteSection: q(() => Promise.resolve({})),
      createImageUpload: q(() => Promise.resolve({})),
      confirmImageUpload: q(() => Promise.resolve({})),
    },
  },
  trpcErrorOf: (e: unknown) => ({
    code: (e as { code?: string }).code ?? null,
    message: e instanceof Error ? e.message : '',
  }),
}));

const wrap = (ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale="es" messages={MESSAGES.es}>
      {ui}
    </NextIntlClientProvider>,
  );

const BOARD_ID = '11111111-1111-4111-8111-111111111111';
const SILLAS = '22222222-2222-4222-8222-222222222222';
const pid = (n: number) => `33333333-3333-4333-8333-33333333333${String(n)}`;
const pin = (n: number, patch: Partial<BoardView['pins'][number]> = {}) => ({
  id: pid(n),
  sectionId: null,
  type: 'product' as 'product' | 'ai_generation' | 'external_image',
  productId: `44444444-4444-4444-8444-44444444444${String(n)}`,
  variantId: null,
  renderId: null,
  title: `Producto ${String(n)}`,
  notes: null,
  available: true,
  likes: 0,
  imageUrl: `/demo/p${String(n)}.jpg`,
  width: null,
  height: null,
  ...patch,
});
const VIEW: BoardView = {
  board: {
    id: BOARD_ID,
    name: 'Oficina Lumen',
    description: 'Planta 3',
    isPublic: false,
    sharePath: '/board/abcdefghijklmnopqrstuvwxyzABCD-_',
    coverPinId: null,
    createdAt: '2026-12-11T15:00:00.000Z',
    updatedAt: '2026-12-11T15:00:00.000Z',
  },
  sections: [{ id: SILLAS, name: 'Sillas' }],
  pins: [
    pin(1, { sectionId: SILLAS }),
    pin(2, { sectionId: SILLAS }),
    pin(3, { sectionId: SILLAS }),
    pin(4, {
      type: 'ai_generation',
      productId: null,
      renderId: pid(9),
      title: null,
      imageUrl: '/api/space-photos/file?token=ia',
    }),
  ],
};

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  push.mockReset();
  m.get.mockResolvedValue(VIEW);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Vista de tableros', () => {
  it('muestra portada, título, cantidad de pines y visibilidad', async () => {
    m.list.mockResolvedValue([
      {
        ...VIEW.board,
        isPublic: true,
        pinCount: 4,
        coverUrl: '/demo/p1.jpg',
      },
    ]);
    wrap(<BoardsGrid />);
    const card = await screen.findByTestId('board-card');
    expect(card).toHaveAttribute('href', `/boards/${BOARD_ID}`);
    expect(card).toHaveTextContent('Oficina Lumen');
    expect(card).toHaveTextContent('Público');
    expect(within(card).getByTestId('board-pin-count')).toHaveTextContent('4 pines');
  });

  it('"Crear tablero" pide nombre y Público/Privado, y abre el tablero nuevo', async () => {
    const user = userEvent.setup();
    m.list.mockResolvedValue([]);
    m.create.mockResolvedValue({ ...VIEW.board, isPublic: true });
    wrap(<BoardsGrid />);
    expect(await screen.findByText('Aún no tienes tableros')).toBeInTheDocument();
    await user.click(screen.getByTestId('board-create'));
    await user.type(screen.getByTestId('board-name'), 'Oficina Lumen');
    expect(screen.getByTestId('board-visibility-private')).toBeChecked();
    await user.click(screen.getByTestId('board-visibility-public'));
    await user.click(screen.getByTestId('board-create-submit'));
    expect(m.create).toHaveBeenCalledWith({ name: 'Oficina Lumen', isPublic: true });
    await waitFor(() => {
      expect(push).toHaveBeenCalledWith(`/boards/${BOARD_ID}`);
    });
  });
});

describe('Interior del tablero', () => {
  it('masonry por secciones; ↑/↓ guarda el nuevo orden de la sección', async () => {
    const user = userEvent.setup();
    m.reorderPins.mockResolvedValue({ ok: true });
    wrap(<BoardEditor boardId={BOARD_ID} />);
    const sections = await screen.findAllByTestId('board-section');
    expect(sections.map((s) => s.getAttribute('aria-label'))).toEqual(['Sillas', 'Sin sección']);
    expect(within(sections[0] as HTMLElement).getByTestId('masonry-grid')).toBeInTheDocument();
    // El primero no sube; el último no baja.
    expect(screen.getByRole('button', { name: 'Mover arriba: Producto 1' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mover abajo: Producto 3' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Mover arriba: Producto 3' }));
    expect(m.reorderPins).toHaveBeenCalledWith({
      boardId: BOARD_ID,
      sectionId: SILLAS,
      pinIds: [pid(1), pid(3), pid(2)],
    });
    const titles = within(sections[0] as HTMLElement)
      .getAllByTestId('board-pin')
      .map((el) => el.getAttribute('data-pin-id'));
    expect(titles).toEqual([pid(1), pid(3), pid(2)]);
    expect(screen.getByText('Pin movido a la posición 2 de 3.')).toBeInTheDocument();
  });

  it('si el orden cambió en otra pestaña, avisa y recarga', async () => {
    const user = userEvent.setup();
    m.reorderPins.mockRejectedValue(Object.assign(new Error('ORDER_STALE'), { code: 'CONFLICT' }));
    wrap(<BoardEditor boardId={BOARD_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Mover abajo: Producto 1' }));
    expect(await screen.findByTestId('board-error')).toHaveTextContent(
      'El orden cambió en otra pestaña',
    );
    expect(m.get).toHaveBeenCalledTimes(2);
  });

  it('mover a sección, eliminar (con confirmación), abrir producto y ver imagen IA en grande', async () => {
    const user = userEvent.setup();
    m.movePin.mockResolvedValue({});
    m.deletePin.mockResolvedValue({});
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    wrap(<BoardEditor boardId={BOARD_ID} />);
    const cards = await screen.findAllByTestId('board-pin');
    const ai = cards.find((c) => c.getAttribute('data-pin-id') === pid(4)) as HTMLElement;
    await user.selectOptions(within(ai).getByTestId('board-pin-move'), SILLAS);
    expect(m.movePin).toHaveBeenCalledWith({ pinId: pid(4), sectionId: SILLAS });

    await user.click(within(ai).getByTestId('board-pin-delete'));
    expect(confirm).toHaveBeenCalledWith('¿Eliminar este pin del tablero?');
    expect(m.deletePin).toHaveBeenCalledWith({ pinId: pid(4) });

    await user.click(within(ai).getByTestId('board-pin-open'));
    const box = await screen.findByTestId('board-lightbox');
    expect(within(box).getByRole('img')).toHaveAttribute('src', '/api/space-photos/file?token=ia');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId('board-lightbox')).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Abrir Producto 2' }));
    expect(push).toHaveBeenCalledWith('/products/44444444-4444-4444-8444-444444444442');
  });

  it('"Añadir pin" desde el catálogo guarda en la sección elegida', async () => {
    const user = userEvent.setup();
    m.searchProducts.mockResolvedValue([
      {
        id: pid(7),
        name: 'Vela Mesh Task Chair',
        sku: 'MS-VELA',
        manufacturer: 'Meridian',
        imageUrl: '/demo/vela.jpg',
      },
    ]);
    m.addPin.mockResolvedValue({ pinId: pid(8), boardId: BOARD_ID, created: true });
    wrap(<BoardEditor boardId={BOARD_ID} />);
    await user.click(await screen.findByTestId('board-add-pin'));
    await user.selectOptions(screen.getByTestId('board-add-pin-section'), SILLAS);
    await user.type(screen.getByTestId('board-catalog-search'), 'vela');
    await screen.findByTestId('board-catalog-result');
    await user.click(screen.getByRole('button', { name: 'Guardar: Vela Mesh Task Chair' }));
    expect(m.addPin).toHaveBeenCalledWith({
      type: 'product',
      boardId: BOARD_ID,
      productId: pid(7),
      sectionId: SILLAS,
    });
    expect(
      await screen.findByRole('button', { name: 'Guardar: Vela Mesh Task Chair' }),
    ).toBeDisabled();
  });
});

describe('Enlace público', () => {
  it('modo presentación: foto, nombre y "Me gusta"; ningún precio', async () => {
    const user = userEvent.setup();
    m.publicView.mockResolvedValue({
      name: 'Propuesta Lumen',
      description: null,
      sections: [{ id: SILLAS, name: 'Sillas' }],
      pins: [
        {
          id: pid(1),
          sectionId: SILLAS,
          type: 'product',
          title: 'Vela Mesh Task Chair',
          imageUrl: '/demo/vela.jpg',
          width: null,
          height: null,
          likes: 0,
          likedByMe: false,
        },
      ],
    });
    wrap(<PublicBoardView token="abcdefghijklmnopqrstuvwxyzABCD-_" />);
    expect(await screen.findByTestId('public-board-name')).toHaveTextContent('Propuesta Lumen');
    expect(screen.getByText('Vela Mesh Task Chair')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$|USD|precio|price|margen/i);
    await user.click(screen.getByTestId('public-like'));
    await waitFor(() => {
      expect(screen.getByTestId('public-like')).toHaveAttribute('aria-pressed', 'true');
    });
  });

  it('tablero privado o enlace inválido → aviso sin revelar nada', async () => {
    m.publicView.mockRejectedValue(
      Object.assign(new Error('BOARD_NOT_FOUND'), { code: 'NOT_FOUND' }),
    );
    wrap(<PublicBoardView token="abcdefghijklmnopqrstuvwxyzABCD-_" />);
    expect(
      await screen.findByText('Este tablero no existe o ya no es público.'),
    ).toBeInTheDocument();
  });
});
