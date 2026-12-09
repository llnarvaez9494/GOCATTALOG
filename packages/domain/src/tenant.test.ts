import { describe, expect, it } from 'vitest';

import { tenantSlugSchema } from './tenant';

describe('tenantSlugSchema', () => {
  it.each(['acme', 'acme-furniture', 'dealer-01'])('acepta "%s"', (slug) => {
    expect(tenantSlugSchema.parse(slug)).toBe(slug);
  });

  it('recorta espacios', () => {
    expect(tenantSlugSchema.parse('  acme  ')).toBe('acme');
  });

  it.each(['ab', 'Acme', 'acme_furniture', '-acme', 'acme-', 'a'.repeat(64)])(
    'rechaza "%s"',
    (slug) => {
      expect(tenantSlugSchema.safeParse(slug).success).toBe(false);
    },
  );
});
