import {
  DETECTION_LABEL_CATEGORY,
  GENERIC_DETECTION_VOCABULARY,
  OFFICE_CATEGORY_CODES,
  OFFICE_DETECTION_VOCABULARY,
} from '@gocattalog/domain';
import { describe, expect, it } from 'vitest';

import { categoryForLabel } from './labels';
import { createStubBackends } from './providers/stub';
import { createMemoryStorage } from './storage';

describe('categoryForLabel (vocabulario del Finder)', () => {
  it('todo el vocabulario de oficina tiene una categoría de oficina válida', () => {
    for (const label of OFFICE_DETECTION_VOCABULARY) {
      const category = categoryForLabel(label);
      expect(category, label).not.toBeNull();
      expect(OFFICE_CATEGORY_CODES).toContain(category);
      expect(category).toBe(DETECTION_LABEL_CATEGORY[label]);
    }
  });

  it('casos que las reglas por palabra resolvían mal ahora son explícitos', () => {
    expect(categoryForLabel('table lamp')).toBe('accessory');
    expect(categoryForLabel('side table')).toBe('lounge');
    expect(categoryForLabel('height-adjustable desk')).toBe('workstation');
    expect(categoryForLabel('booth')).toBe('acoustic');
    expect(categoryForLabel('stool')).toBe('guest_seating');
    expect(categoryForLabel('  Task Chair ')).toBe('task_seating');
  });

  it('el vocabulario genérico mapea o queda sin categoría (cama, cómoda, mueble TV)', () => {
    for (const label of GENERIC_DETECTION_VOCABULARY) {
      expect(categoryForLabel(label)).toBe(DETECTION_LABEL_CATEGORY[label]);
    }
    expect(categoryForLabel('bed')).toBeNull();
    // Etiquetas libres siguen usando las reglas por palabra.
    expect(categoryForLabel('mesh chair')).toBe('task_seating');
    expect(categoryForLabel('floor lamp')).toBe('accessory');
    expect(categoryForLabel('plant pot')).toBeNull();
  });
});

describe('stub: convenciones de foto', () => {
  const { detection } = createStubBackends({ storage: createMemoryStorage(), latencyMs: 0 });
  const office = [...OFFICE_DETECTION_VOCABULARY];

  it('con el vocabulario largo "ve" entre 5 y 8 objetos, estables por foto', async () => {
    const a = await detection.detectObjects('https://x/oficina-open-plan.jpg', office);
    expect(a.value.length).toBeGreaterThanOrEqual(5);
    expect(a.value.length).toBeLessThanOrEqual(8);
    const b = await detection.detectObjects('https://x/oficina-open-plan.jpg', office);
    expect(b.value).toEqual(a.value);
  });

  it('una foto "vacia" no tiene objetos', async () => {
    const r = await detection.detectObjects('https://x/sala-vacia.jpg', office);
    expect(r.value).toEqual([]);
  });

  it('una foto "residencial" solo tiene objetos del vocabulario genérico', async () => {
    const r = await detection.detectObjects('https://x/casa-residencial.jpg', office);
    for (const o of r.value) expect(GENERIC_DETECTION_VOCABULARY).toContain(o.label);
  });
});
