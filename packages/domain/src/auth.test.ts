import { describe, expect, it } from 'vitest';

import {
  emailSchema,
  extractEmailDomain,
  isFreeMailDomain,
  isTenantRole,
  passwordSchema,
  userRoleSchema,
} from './auth';

describe('extractEmailDomain', () => {
  it.each([
    ['maria@studio-lumen.com', 'studio-lumen.com'],
    ['  Ops@NorthBeam.Example.COM ', 'northbeam.example.com'],
    ['a.b+tag@sub.dealer.co.uk', 'sub.dealer.co.uk'],
    ['user@gmail.com', 'gmail.com'],
  ])('%s → %s', (email, domain) => {
    expect(extractEmailDomain(email)).toBe(domain);
  });

  it.each(['', 'sin-arroba', 'a@', '@dominio.com', 'a@b@c.com', 'a@localhost'])(
    'rechaza %j',
    (email) => {
      expect(() => extractEmailDomain(email)).toThrow();
    },
  );
});

describe('isFreeMailDomain', () => {
  it('distingue correo gratuito de dominio corporativo', () => {
    expect(isFreeMailDomain('gmail.com')).toBe(true);
    expect(isFreeMailDomain('Outlook.com')).toBe(true);
    expect(isFreeMailDomain('studio-lumen.com')).toBe(false);
  });
});

describe('schemas de auth', () => {
  it('normaliza el email', () => {
    expect(emailSchema.parse('  X@Y.COM ')).toBe('x@y.com');
  });

  it('exige contraseña de 10 a 72 bytes', () => {
    expect(passwordSchema.safeParse('corta').success).toBe(false);
    expect(passwordSchema.safeParse('suficiente-larga').success).toBe(true);
    expect(passwordSchema.safeParse('ñ'.repeat(40)).success).toBe(false); // 80 bytes
  });

  it('roles', () => {
    expect(userRoleSchema.options).toEqual(['admin', 'manufacturer', 'dealer', 'designer']);
    expect(isTenantRole('manufacturer')).toBe(true);
    expect(isTenantRole('dealer')).toBe(true);
    expect(isTenantRole('admin')).toBe(false);
    expect(isTenantRole('designer')).toBe(false);
  });
});
