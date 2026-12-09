'use client';

import { useVirtualizer, type Rect } from '@tanstack/react-virtual';
import { useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { cn } from '../lib/cn';
import { Button } from './button';
import { Input, inputClassName, Label } from './input';

export interface DataTableColumn<T> {
  id: string;
  header: string;
  /** Valor de la celda: se usa para filtrar y como contenido por defecto. */
  value: (row: T) => string | number;
  /** Render personalizado (badges, enlaces…). */
  cell?: (row: T) => ReactNode;
  /** Filtro por valor exacto: aparece un <select> con estas opciones. */
  filterOptions?: readonly { value: string; label: string }[];
  /** Pista de grid CSS, p. ej. 'minmax(12rem, 2fr)'. Por defecto 'minmax(8rem, 1fr)'. */
  width?: string;
  align?: 'start' | 'end';
}

export interface DataTableFilters {
  query: string;
  columns: Record<string, string>;
}

export interface DataTableProps<T> {
  /** Identificador estable: es la clave de los filtros guardados. */
  id: string;
  /** Nombre accesible de la tabla. */
  caption: string;
  columns: readonly DataTableColumn<T>[];
  rows: readonly T[];
  getRowId: (row: T) => string;
  onRowActivate?: (row: T) => void;
  /** Alto de la zona con scroll (px). */
  height?: number;
  rowHeight?: number;
  /** Dónde persistir los filtros. Por defecto localStorage; null = no persistir. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** Medidas iniciales del viewport (entornos sin layout, p. ej. tests o SSR). */
  initialRect?: Rect;
  /**
   * Ancho mínimo de la tabla (CSS). Por debajo, la tabla entera se desplaza en horizontal y
   * las columnas siguen alineadas. Por defecto, 10rem por columna.
   */
  minWidth?: string;
  className?: string;
}

const EMPTY_FILTERS: DataTableFilters = { query: '', columns: {} };
const HEADER_HEIGHT = 40;
export const dataTableStorageKey = (id: string) => `gc:data-table:${id}`;

function readFilters(storage: DataTableProps<unknown>['storage'], id: string): DataTableFilters {
  try {
    const raw = storage?.getItem(dataTableStorageKey(id));
    if (!raw) return EMPTY_FILTERS;
    const parsed = JSON.parse(raw) as Partial<DataTableFilters>;
    return {
      query: typeof parsed.query === 'string' ? parsed.query : '',
      columns:
        parsed.columns && typeof parsed.columns === 'object'
          ? Object.fromEntries(
              Object.entries(parsed.columns).filter(([, v]) => typeof v === 'string'),
            )
          : {},
    };
  } catch {
    return EMPTY_FILTERS;
  }
}

const defaultStorage = () => (typeof window === 'undefined' ? null : window.localStorage);

/**
 * Tabla para catálogos grandes: solo se montan en el DOM las filas visibles (+ margen), así
 * 100 o 10 000 filas cuestan lo mismo. Filtros (texto + por columna) persistentes por `id`.
 * Teclado: Tab entra a la tabla; flechas, Re Pág/Av Pág, Inicio/Fin mueven la fila activa;
 * Enter la abre.
 */
export function DataTable<T>({
  id,
  caption,
  columns,
  rows,
  getRowId,
  onRowActivate,
  height = 480,
  rowHeight = 44,
  storage,
  initialRect,
  minWidth,
  className,
}: DataTableProps<T>) {
  const t = useTranslations('table');
  const baseId = useId();
  const store = storage === undefined ? defaultStorage() : storage;

  const [filters, setFilters] = useState<DataTableFilters>(EMPTY_FILTERS);
  const loaded = useRef(false);

  // Se leen tras montar (no en el render inicial) para no romper la hidratación SSR.
  useEffect(() => {
    setFilters(readFilters(store, id));
    loaded.current = true;
  }, [store, id]);

  useEffect(() => {
    if (!loaded.current || !store) return;
    const empty = !filters.query && Object.values(filters.columns).every((v) => !v);
    if (empty) store.removeItem(dataTableStorageKey(id));
    else store.setItem(dataTableStorageKey(id), JSON.stringify(filters));
  }, [filters, store, id]);

  const filtered = useMemo(() => {
    const query = filters.query.trim().toLowerCase();
    const active = Object.entries(filters.columns).filter(([, v]) => v);
    if (!query && active.length === 0) return rows;
    const byId = new Map(columns.map((c) => [c.id, c]));
    return rows.filter((row) => {
      for (const [columnId, wanted] of active) {
        const column = byId.get(columnId);
        if (column && String(column.value(row)) !== wanted) return false;
      }
      if (!query) return true;
      return columns.some((c) => String(c.value(row)).toLowerCase().includes(query));
    });
  }, [rows, columns, filters]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 8,
    scrollPaddingStart: HEADER_HEIGHT,
    initialRect,
  });

  const [activeIndex, setActiveIndex] = useState(0);
  useEffect(() => {
    setActiveIndex((i) => Math.min(i, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  const moveTo = (index: number) => {
    const next = Math.max(0, Math.min(filtered.length - 1, index));
    setActiveIndex(next);
    virtualizer.scrollToIndex(next, { align: 'auto' });
  };

  const pageSize = Math.max(1, Math.floor((height - HEADER_HEIGHT) / rowHeight) - 1);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (filtered.length === 0) return;
    const keys: Record<string, () => void> = {
      ArrowDown: () => {
        moveTo(activeIndex + 1);
      },
      ArrowUp: () => {
        moveTo(activeIndex - 1);
      },
      PageDown: () => {
        moveTo(activeIndex + pageSize);
      },
      PageUp: () => {
        moveTo(activeIndex - pageSize);
      },
      Home: () => {
        moveTo(0);
      },
      End: () => {
        moveTo(filtered.length - 1);
      },
      Enter: () => {
        const row = filtered[activeIndex];
        if (row !== undefined) onRowActivate?.(row);
      },
    };
    const handler = keys[event.key];
    if (handler) {
      event.preventDefault();
      handler();
    }
  };

  const gridTemplateColumns = columns.map((c) => c.width ?? 'minmax(8rem, 1fr)').join(' ');
  // Mismo ancho para cabecera y cuerpo: cada fila es su propio grid, y solo con un ancho común
  // resuelven las mismas columnas (si no, en móvil cada fila se ajusta a su contenido).
  const tableMinWidth = minWidth ?? `${String(columns.length * 10)}rem`;
  const rowStyle: CSSProperties = { gridTemplateColumns };
  const rowDomId = (index: number) => `${baseId}-row-${String(index)}`;
  const captionId = `${baseId}-caption`;
  const hintId = `${baseId}-hint`;
  const hasFilters = Boolean(filters.query) || Object.values(filters.columns).some(Boolean);
  const activeRow = filtered[activeIndex];

  return (
    <div data-slot="data-table" className={cn('grid gap-3', className)}>
      <div
        role="group"
        aria-label={t('filtersLabel')}
        className="grid gap-2 sm:flex sm:flex-wrap sm:items-end"
      >
        <div className="grid gap-1.5 sm:w-64">
          <Label htmlFor={`${baseId}-q`} className="sr-only">
            {t('searchLabel')}
          </Label>
          <Input
            id={`${baseId}-q`}
            type="search"
            value={filters.query}
            placeholder={t('searchPlaceholder')}
            onChange={(e) => {
              setFilters((f) => ({ ...f, query: e.target.value }));
            }}
          />
        </div>
        {columns
          .filter((c) => c.filterOptions)
          .map((column) => (
            <div key={column.id} className="grid gap-1.5 sm:w-48">
              <Label htmlFor={`${baseId}-f-${column.id}`} className="sr-only">
                {t('filterBy', { column: column.header })}
              </Label>
              <select
                id={`${baseId}-f-${column.id}`}
                value={filters.columns[column.id] ?? ''}
                onChange={(e) => {
                  const value = e.target.value;
                  setFilters((f) => ({ ...f, columns: { ...f.columns, [column.id]: value } }));
                }}
                className={inputClassName}
              >
                <option value="">{t('filterBy', { column: column.header })}</option>
                {column.filterOptions?.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          ))}
        {hasFilters ? (
          <Button
            variant="ghost"
            onClick={() => {
              setFilters(EMPTY_FILTERS);
            }}
          >
            {t('clearFilters')}
          </Button>
        ) : null}
        <p aria-live="polite" className="text-sm text-muted-foreground sm:ml-auto">
          {t('rowCount', { shown: filtered.length, total: rows.length })}
        </p>
      </div>

      <p id={captionId} className="sr-only">
        {caption}
      </p>
      <p id={hintId} className="sr-only">
        {t('keyboardHint')}
      </p>
      <div
        ref={scrollRef}
        role="grid"
        tabIndex={0}
        aria-labelledby={captionId}
        aria-describedby={hintId}
        aria-rowcount={filtered.length + 1}
        aria-colcount={columns.length}
        aria-activedescendant={activeRow === undefined ? undefined : rowDomId(activeIndex)}
        onKeyDown={onKeyDown}
        style={{ height }}
        className="relative overflow-auto rounded-md border bg-background text-sm focus-visible:outline-2 focus-visible:outline-ring"
      >
        <div
          role="rowgroup"
          className="sticky top-0 z-10 bg-surface"
          style={{ minWidth: tableMinWidth }}
        >
          <div
            role="row"
            aria-rowindex={1}
            style={{ ...rowStyle, height: HEADER_HEIGHT }}
            className="grid items-center border-b"
          >
            {columns.map((column) => (
              <div
                key={column.id}
                role="columnheader"
                className={cn(
                  'truncate px-3 text-xs font-semibold text-muted-foreground',
                  column.align === 'end' && 'text-right',
                )}
              >
                {column.header}
              </div>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="px-3 py-8 text-center text-muted-foreground">{t('noResults')}</p>
        ) : (
          <div
            role="rowgroup"
            className="relative"
            style={{ height: virtualizer.getTotalSize(), minWidth: tableMinWidth }}
          >
            {virtualizer.getVirtualItems().map((item) => {
              const row = filtered[item.index];
              if (row === undefined) return null;
              const active = item.index === activeIndex;
              return (
                <div
                  key={getRowId(row)}
                  id={rowDomId(item.index)}
                  role="row"
                  aria-rowindex={item.index + 2}
                  aria-selected={active}
                  data-index={item.index}
                  onClick={() => {
                    setActiveIndex(item.index);
                    onRowActivate?.(row);
                  }}
                  style={{
                    ...rowStyle,
                    height: item.size,
                    transform: `translateY(${String(item.start)}px)`,
                  }}
                  className={cn(
                    'absolute inset-x-0 top-0 grid cursor-default items-center border-b',
                    active ? 'bg-muted' : 'hover:bg-muted/60',
                  )}
                >
                  {columns.map((column) => (
                    <div
                      key={column.id}
                      role="gridcell"
                      className={cn('truncate px-3', column.align === 'end' && 'text-right')}
                    >
                      {column.cell ? column.cell(row) : column.value(row)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
