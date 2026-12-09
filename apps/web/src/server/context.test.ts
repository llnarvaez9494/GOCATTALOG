import { describe, expect, it } from 'vitest';

import { getClientIpPolicy, readClientIp } from './client-ip';
import { appRouter } from './router';
import { createCallerFactory, createContext, readBearerToken } from './trpc';

const createCaller = createCallerFactory(appRouter);
const noServices = () => {
  throw new Error('servicios no configurados');
};

describe('contexto por request', () => {
  it('lee el Bearer token', () => {
    expect(readBearerToken(new Headers({ authorization: 'Bearer abc.def.ghi' }))).toBe(
      'abc.def.ghi',
    );
    expect(readBearerToken(new Headers({ authorization: 'Basic xyz' }))).toBeNull();
  });

  it('health no necesita base ni Supabase (servicios perezosos)', async () => {
    const ctx = createContext(noServices, new Request('http://localhost/api/trpc/health'), {
      source: 'none',
    });
    const res = await createCaller(ctx).health();
    expect(res.status).toBe('ok');
  });
});

describe('IP del cliente: solo headers de un proxy de confianza', () => {
  // El cliente manda un x-forwarded-for falso; el proxy añade la IP real al final.
  const spoofed = new Headers({ 'x-forwarded-for': '6.6.6.6, 203.0.113.5' });

  it('xff (1 proxy): toma la entrada que escribió el proxy, no la del cliente', () => {
    expect(readClientIp(spoofed, { source: 'xff', trustedHops: 1 })).toBe('203.0.113.5');
  });

  it('xff (2 proxies): toma la entrada N-ésima desde la derecha', () => {
    const headers = new Headers({ 'x-forwarded-for': '6.6.6.6, 203.0.113.5, 10.0.0.2' });
    expect(readClientIp(headers, { source: 'xff', trustedHops: 2 })).toBe('203.0.113.5');
    // Menos entradas que proxies: no se adivina.
    const short = new Headers({ 'x-forwarded-for': '1.2.3.4' });
    expect(readClientIp(short, { source: 'xff', trustedHops: 2 })).toBe('unknown');
  });

  it('rotar un x-forwarded-for falso NO cambia la IP detectada (no salta el límite)', () => {
    const policy = { source: 'xff', trustedHops: 1 } as const;
    const ips = ['1.1.1.1', '2.2.2.2', '3.3.3.3'].map((fake) =>
      readClientIp(new Headers({ 'x-forwarded-for': `${fake}, 203.0.113.5` }), policy),
    );
    expect(new Set(ips)).toEqual(new Set(['203.0.113.5']));
  });

  it('vercel: usa x-vercel-forwarded-for / x-real-ip e ignora x-forwarded-for', () => {
    const vercel = new Headers({
      'x-forwarded-for': '6.6.6.6',
      'x-vercel-forwarded-for': '203.0.113.7',
    });
    expect(readClientIp(vercel, { source: 'vercel' })).toBe('203.0.113.7');
    const realIp = new Headers({ 'x-forwarded-for': '6.6.6.6', 'x-real-ip': '203.0.113.8' });
    expect(readClientIp(realIp, { source: 'vercel' })).toBe('203.0.113.8');
  });

  it('none: no confía en ningún header', () => {
    expect(readClientIp(spoofed, { source: 'none' })).toBe('unknown');
  });

  it('la política sale del entorno', () => {
    expect(getClientIpPolicy({ VERCEL: '1' })).toEqual({ source: 'vercel' });
    expect(getClientIpPolicy({})).toEqual({ source: 'xff', trustedHops: 1 });
    expect(getClientIpPolicy({ CLIENT_IP_SOURCE: 'xff', TRUSTED_PROXY_HOPS: '2' })).toEqual({
      source: 'xff',
      trustedHops: 2,
    });
    expect(getClientIpPolicy({ CLIENT_IP_SOURCE: 'none', VERCEL: '1' })).toEqual({
      source: 'none',
    });
    expect(() => getClientIpPolicy({ CLIENT_IP_SOURCE: 'cualquiera' })).toThrow();
  });

  it('createContext aplica la política al request', () => {
    const req = new Request('http://localhost/', { headers: spoofed });
    const ctx = createContext(noServices, req, { source: 'xff', trustedHops: 1 });
    expect(ctx.clientIp).toBe('203.0.113.5');
  });
});
