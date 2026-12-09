import { describe, expect, it } from 'vitest';

import { healthStatusSchema } from './health';

describe('healthStatusSchema', () => {
  it('acepta un estado válido', () => {
    const value = { status: 'ok', service: 'web', timestamp: new Date().toISOString() };
    expect(healthStatusSchema.parse(value)).toEqual(value);
  });

  it('rechaza estado distinto de ok y fechas inválidas', () => {
    expect(
      healthStatusSchema.safeParse({ status: 'down', service: 'web', timestamp: 'x' }).success,
    ).toBe(false);
  });
});
