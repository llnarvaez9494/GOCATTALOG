import type { AIScope } from './types';

/** Helpers compartidos por los tests del paquete. */
export const SCOPE: AIScope = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  designerId: '00000000-0000-4000-8000-000000000002',
};

/** `wait` que no espera de verdad pero registra cuánto se pidió (latencia del stub). */
export function recordingWait() {
  const calls: number[] = [];
  return {
    calls,
    wait: (ms: number) => {
      calls.push(ms);
      return Promise.resolve();
    },
  };
}

interface Route {
  match: (url: string, init?: RequestInit) => boolean;
  respond: (url: string, init?: RequestInit) => Response | Promise<Response>;
}

/** fetch simulado: cada ruta responde una vez por llamada; registra todas las peticiones. */
export function mockFetch(routes: Route[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl = (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    const route = routes.find((r) => r.match(url, init));
    if (!route) return Promise.resolve(new Response('not found', { status: 404 }));
    return Promise.resolve(route.respond(url, init));
  };
  return { calls, fetch: fetchImpl };
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
