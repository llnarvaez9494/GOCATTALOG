// @vitest-environment jsdom
import { MESSAGES } from '@gocattalog/ui/i18n-config';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { MatchResultsView, type MatchData, type MatchResultsViewProps } from './match-panel';

vi.mock('@/lib/trpc', () => ({
  api: {},
  trpcErrorOf: () => ({ code: null, message: '' }),
}));

const result = (n: number, patch: Partial<MatchData['results'][number]> = {}) => ({
  productId: `00000000-0000-4000-8000-00000000000${String(n)}`,
  sku: `SKU-${String(n)}`,
  name: `Silla ${String(n)}`,
  manufacturer: 'Meridian Seating',
  imageUrl: `https://img.test/${String(n)}.jpg`,
  variantId: null,
  similarity: 0.9,
  price: { visibility: 'from' as const, from: '500.00', currency: 'USD' },
  availability: 'in_stock' as const,
  quickship: false,
  quickshipDays: null,
  leadTime: { minWeeks: 2, maxWeeks: 3 },
  badges: [],
  baaTaa: false,
  ...patch,
});

const DATA: MatchData = {
  queryId: '11111111-1111-4111-8111-111111111111',
  objectId: 'ai-1',
  category: 'task_seating',
  label: 'task chair',
  filters: {},
  total: 7,
  filteredTotal: 2,
  results: [
    result(1, { quickship: true, quickshipDays: 5, baaTaa: true, badges: ['bifma'] }),
    result(2, { availability: 'made_to_order', similarity: 0.94 }),
  ],
  facets: {
    applications: [
      { value: 'ergonomic', count: 3 },
      { value: 'drafting', count: 1 },
    ],
    price: { min: 295, max: 1250 },
  },
  searchMs: 12,
};

function setup(props: Partial<MatchResultsViewProps> = {}) {
  const onFiltersChange = vi.fn();
  const view = render(
    <NextIntlClientProvider locale="es" messages={MESSAGES.es}>
      <MatchResultsView
        objectName="Silla operativa"
        data={DATA}
        filters={{}}
        loading={false}
        error={null}
        onFiltersChange={onFiltersChange}
        onRetry={vi.fn()}
        onClose={vi.fn()}
        {...props}
      />
    </NextIntlClientProvider>,
  );
  return { onFiltersChange, view };
}

describe('MatchResultsView', () => {
  it('lista en el orden del servidor con imagen, nombre, SKU, precio "desde" y badges', () => {
    setup();
    const cards = within(screen.getByTestId('finder-match-results')).getAllByTestId(
      'finder-match-result',
    );
    expect(cards).toHaveLength(2);
    // El servidor ya re-rankeó: In Stock (0,90) antes que Made to Order (0,94).
    expect(cards[0]).toHaveTextContent('Silla 1');
    expect(cards[0]).toHaveTextContent('SKU SKU-1');
    expect(cards[0]).toHaveTextContent('Desde (aprox.)');
    expect(cards[0]).toHaveTextContent('En stock');
    expect(cards[0]).toHaveTextContent('BAA/TAA');
    expect(cards[0]).toHaveTextContent('BIFMA');
    expect(cards[0]).toHaveTextContent('90% similar');
    expect(within(cards[0] as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      `/products/${result(1).productId}`,
    );
    expect(cards[1]).toHaveTextContent('Bajo pedido');
    expect(screen.getByText(/2 productos coinciden/)).toBeInTheDocument();
  });

  it('"Reemplazar en mi foto" entrega el producto del catálogo elegido', async () => {
    const user = userEvent.setup();
    const onReplace = vi.fn();
    setup({ onReplace });
    const buttons = screen.getAllByTestId('finder-match-replace');
    expect(buttons).toHaveLength(2);
    expect(buttons[1]).toHaveAccessibleName('Reemplazar en mi foto con Silla 2');
    await user.click(buttons[1] as HTMLElement);
    expect(onReplace).toHaveBeenCalledWith(
      expect.objectContaining({ productId: result(2).productId }),
    );
  });

  it('cambiar un filtro avisa sin recargar (BAA/TAA, quick-ship, aplicación, plazo)', async () => {
    const user = userEvent.setup();
    const { onFiltersChange } = setup();
    await user.click(screen.getByTestId('finder-match-filter-baa'));
    expect(onFiltersChange).toHaveBeenLastCalledWith({ baaTaa: true });
    await user.click(screen.getByTestId('finder-match-filter-quickship'));
    expect(onFiltersChange).toHaveBeenLastCalledWith({ quickship: true });
    await user.click(screen.getByLabelText('drafting (1)'));
    expect(onFiltersChange).toHaveBeenLastCalledWith({ applications: ['drafting'] });
    await user.type(screen.getByTestId('finder-match-filter-lead'), '4{Enter}');
    expect(onFiltersChange).toHaveBeenLastCalledWith({ maxLeadTimeWeeks: 4 });
  });

  it('sin resultados: "No encontramos coincidencias" y sugiere filtros manuales', async () => {
    const user = userEvent.setup();
    const empty = { ...DATA, filteredTotal: 0, results: [] };
    const { view } = setup({ data: empty });
    const box = screen.getByTestId('finder-match-empty');
    expect(box).toHaveTextContent('No encontramos coincidencias');
    expect(box).toHaveTextContent('filtros manuales');
    view.unmount();

    const { onFiltersChange } = setup({ data: empty, filters: { baaTaa: true } });
    const withFilters = screen.getByTestId('finder-match-empty');
    expect(withFilters).toHaveTextContent('Quita alguno');
    await user.click(within(withFilters).getByRole('button', { name: 'Quitar filtros' }));
    expect(onFiltersChange).toHaveBeenLastCalledWith({});
  });

  it('objeto sin categoría: mensaje claro y filtros deshabilitados', () => {
    setup({ data: null, error: 'noCategory' });
    expect(screen.getByTestId('finder-match-error')).toHaveTextContent(
      'no es mobiliario de oficina',
    );
    expect(screen.getByTestId('finder-match-filter-baa')).toBeDisabled();
  });
});
