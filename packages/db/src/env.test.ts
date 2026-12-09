import { describe, expect, it } from 'vitest';

import { parseDatabaseUrl } from './env';

describe('parseDatabaseUrl', () => {
  it('acepta URLs postgres', () => {
    expect(parseDatabaseUrl('postgres://user:pass@localhost:5432/app').hostname).toBe('localhost');
    expect(parseDatabaseUrl('postgresql://localhost/app').pathname).toBe('/app');
  });

  it.each([undefined, '', '   '])('falla si falta (%s)', (value) => {
    expect(() => parseDatabaseUrl(value)).toThrow('no está definida');
  });

  it('falla con URL inválida o protocolo no soportado', () => {
    expect(() => parseDatabaseUrl('no-es-url')).toThrow('no es una URL válida');
    expect(() => parseDatabaseUrl('mysql://localhost/app')).toThrow('postgres://');
  });

  it('no filtra credenciales en el error', () => {
    expect(() => parseDatabaseUrl('mysql://user:secreto@localhost/app')).not.toThrow(/secreto/);
  });
});
