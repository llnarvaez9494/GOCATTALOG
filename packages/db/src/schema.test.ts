import { describe, expect, it } from 'vitest';

import { schema } from './schema';

describe('schema', () => {
  it('arranca vacío (sin tablas configuradas)', () => {
    expect(Object.keys(schema)).toHaveLength(0);
  });
});
