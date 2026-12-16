import { describe, expect, it } from 'vitest';

import { createSpecialistInquiryInputSchema } from './specialist';

const productId = '10000000-0000-4000-8000-000000000001';

describe('consulta "Hablar con un especialista"', () => {
  it('mensaje de 10 a 1000 caracteres (sin contar espacios de los extremos)', () => {
    const ok = { context: { kind: 'product', productId }, message: '  Plazo para 40 sillas?  ' };
    const parsed = createSpecialistInquiryInputSchema.parse(ok);
    expect(parsed.message).toBe('Plazo para 40 sillas?');
    expect(
      createSpecialistInquiryInputSchema.safeParse({ ...ok, message: '   corto    ' }).success,
    ).toBe(false);
    expect(
      createSpecialistInquiryInputSchema.safeParse({ ...ok, message: 'x'.repeat(1001) }).success,
    ).toBe(false);
  });

  it('contexto: producto o cotización, nunca otra cosa', () => {
    const message = 'Necesito una muestra del tapizado.';
    expect(
      createSpecialistInquiryInputSchema.safeParse({
        context: { kind: 'quote', quoteId: productId },
        message,
      }).success,
    ).toBe(true);
    expect(
      createSpecialistInquiryInputSchema.safeParse({
        context: { kind: 'board', boardId: productId },
        message,
      }).success,
    ).toBe(false);
    expect(
      createSpecialistInquiryInputSchema.safeParse({
        context: { kind: 'product', productId, tenantId: productId },
        message,
      }).success,
    ).toBe(false);
  });
});
