import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { renderUi } from '../test/render';
import { DataTable, dataTableStorageKey, type DataTableColumn } from './data-table';

interface Row {
  id: string;
  name: string;
  category: string;
  weeks: number;
}

const CATEGORIES = ['storage', 'lounge', 'task_seating'] as const;
const makeRows = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `p${String(i)}`,
    name: `Model ${String(i + 1).padStart(5, '0')}`,
    category: CATEGORIES[i % CATEGORIES.length] ?? 'storage',
    weeks: (i % 12) + 1,
  }));

const columns: DataTableColumn<Row>[] = [
  { id: 'name', header: 'Product', value: (r) => r.name, width: 'minmax(12rem, 2fr)' },
  {
    id: 'category',
    header: 'Category',
    value: (r) => r.category,
    filterOptions: CATEGORIES.map((c) => ({ value: c, label: c })),
  },
  { id: 'weeks', header: 'Lead time', value: (r) => r.weeks, align: 'end' },
];

const HEIGHT = 480;
const ROW = 44;
const RECT = { width: 900, height: HEIGHT };
// Filas visibles + overscan (8 por lado) + margen: el DOM nunca crece con el total.
const MAX_MOUNTED = Math.ceil(HEIGHT / ROW) + 2 * 8 + 2;

function renderTable(rows: Row[], props: { onRowActivate?: (r: Row) => void } = {}) {
  return renderUi(
    <DataTable
      id="catalog"
      caption="Products"
      columns={columns}
      rows={rows}
      getRowId={(r) => r.id}
      height={HEIGHT}
      rowHeight={ROW}
      initialRect={RECT}
      {...props}
    />,
  );
}

// jsdom no hace layout (clientHeight = 0): el virtualizador mide el viewport así, como en un navegador.
const proto = HTMLElement.prototype;
const original = {
  height: Object.getOwnPropertyDescriptor(proto, 'clientHeight'),
  width: Object.getOwnPropertyDescriptor(proto, 'clientWidth'),
};
beforeAll(() => {
  Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => HEIGHT });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => RECT.width });
});
afterAll(() => {
  if (original.height) Object.defineProperty(proto, 'clientHeight', original.height);
  if (original.width) Object.defineProperty(proto, 'clientWidth', original.width);
});

const bodyRows = () =>
  screen.getAllByRole('row').filter((row) => row.getAttribute('aria-rowindex') !== '1');

describe('DataTable virtualizada', () => {
  it.each([100, 1000, 10_000])('%i filas: solo monta las visibles', (count) => {
    const started = performance.now();
    renderTable(makeRows(count));
    const elapsed = performance.now() - started;

    const grid = screen.getByRole('grid', { name: 'Products' });
    expect(grid).toHaveAttribute('aria-rowcount', String(count + 1));
    const mounted = bodyRows().length;
    expect(mounted).toBeGreaterThan(5);
    expect(mounted).toBeLessThanOrEqual(MAX_MOUNTED);
    // Presupuesto holgado (jsdom en CI): 100 y 10 000 filas cuestan casi lo mismo.
    expect(elapsed).toBeLessThan(1500);
  });

  it('filtra por texto y por columna, y los filtros sobreviven a un remontaje', async () => {
    const user = userEvent.setup();
    const { unmount } = renderTable(makeRows(100));
    await user.type(screen.getByRole('searchbox', { name: 'Filter rows' }), 'Model 0001');
    expect(screen.getByText('10 rows of 100')).toBeInTheDocument(); // Model 00010 … 00019
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Filter by Category' }),
      'lounge',
    );
    expect(screen.getByText('3 rows of 100')).toBeInTheDocument();

    const saved = JSON.parse(
      window.localStorage.getItem(dataTableStorageKey('catalog')) ?? '{}',
    ) as {
      query?: string;
      columns?: Record<string, string>;
    };
    expect(saved).toEqual({ query: 'Model 0001', columns: { category: 'lounge' } });
    const shown = bodyRows().length;

    unmount();
    renderTable(makeRows(100));
    await waitFor(() => {
      expect(screen.getByRole('searchbox', { name: 'Filter rows' })).toHaveValue('Model 0001');
    });
    expect(screen.getByRole('combobox', { name: 'Filter by Category' })).toHaveValue('lounge');
    expect(bodyRows()).toHaveLength(shown);

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('100 rows of 100')).toBeInTheDocument();
    expect(window.localStorage.getItem(dataTableStorageKey('catalog'))).toBeNull();
  });

  it('sin coincidencias muestra el mensaje traducido', async () => {
    const user = userEvent.setup();
    renderTable(makeRows(100));
    await user.type(screen.getByRole('searchbox', { name: 'Filter rows' }), 'zzz');
    expect(screen.getByText('No rows match the current filters.')).toBeInTheDocument();
  });

  it('teclado: flechas, Fin/Inicio y Enter sobre la fila activa', async () => {
    const user = userEvent.setup();
    const onRowActivate = vi.fn();
    renderTable(makeRows(100), { onRowActivate });
    const grid = screen.getByRole('grid', { name: 'Products' });

    // Tab: buscador → filtro de categoría → tabla.
    await user.tab();
    await user.tab();
    await user.tab();
    expect(grid).toHaveFocus();

    const active = () => document.getElementById(grid.getAttribute('aria-activedescendant') ?? '');
    expect(active()).toHaveAttribute('aria-rowindex', '2');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(active()).toHaveAttribute('aria-rowindex', '4');
    await user.keyboard('{Enter}');
    expect(onRowActivate).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'p2' }));

    await user.keyboard('{End}');
    await waitFor(() => {
      expect(grid.getAttribute('aria-activedescendant')).toMatch(/-row-99$/);
    });
    await user.keyboard('{Home}');
    expect(grid.getAttribute('aria-activedescendant')).toMatch(/-row-0$/);
  });
});
