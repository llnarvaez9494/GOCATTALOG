import { describe, expect, it } from 'vitest';

import { appRouter } from './router';
import { createCallerFactory, createContext, readBearerToken, readClientIp } from './trpc';

const createCaller = createCallerFactory(appRouter);

describe('contexto por request', () => {
  it('lee el Bearer token y la IP del cliente', () => {
    const headers = new Headers({
      authorization: 'Bearer abc.def.ghi',
      'x-forwarded-for': '203.0.113.5, 10.0.0.1',
    });
    expect(readBearerToken(headers)).toBe('abc.def.ghi');
    expect(readClientIp(headers)).toBe('203.0.113.5');
    expect(readBearerToken(new Headers({ authorization: 'Basic xyz' }))).toBeNull();
    expect(readClientIp(new Headers())).toBe('unknown');
  });

  it('health no necesita base ni Supabase (servicios perezosos)', async () => {
    const ctx = createContext(() => {
      throw new Error('servicios no configurados');
    }, new Request('http://localhost/api/trpc/health'));
    const res = await createCaller(ctx).health();
    expect(res.status).toBe('ok');
  });
});
