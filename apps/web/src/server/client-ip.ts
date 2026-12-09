import { z } from 'zod';

/**
 * De dónde sale la IP del cliente. Un route handler de Next no ve la IP del socket, así que
 * dependemos de headers; solo confiamos en los que fija un proxy de confianza:
 *  - vercel → `x-vercel-forwarded-for` / `x-real-ip`: Vercel los reescribe en su borde, el
 *             cliente no puede inyectarlos.
 *  - xff    → detrás de N proxies propios que AÑADEN su hop a `x-forwarded-for`: se toma la
 *             entrada N-ésima desde la derecha (la que escribió el proxy más externo). Las
 *             entradas de la izquierda las controla el cliente y se ignoran.
 *  - none   → sin proxy de confianza: no se lee ningún header ('unknown').
 */
export type ClientIpPolicy =
  { source: 'vercel' } | { source: 'xff'; trustedHops: number } | { source: 'none' };

export const UNKNOWN_IP = 'unknown';

const ipEnvSchema = z.object({
  CLIENT_IP_SOURCE: z.enum(['vercel', 'xff', 'none']).optional(),
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(1).max(10).default(1),
  VERCEL: z.string().optional(),
});

/**
 * Política según el entorno: CLIENT_IP_SOURCE explícita, o `vercel` cuando corre en Vercel
 * (VERCEL=1), o `xff` con TRUSTED_PROXY_HOPS (1 por defecto) en cualquier otro hosting.
 */
export function getClientIpPolicy(env: Record<string, string | undefined>): ClientIpPolicy {
  const parsed = ipEnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error('CLIENT_IP_SOURCE o TRUSTED_PROXY_HOPS inválidas');
  }
  const { CLIENT_IP_SOURCE, TRUSTED_PROXY_HOPS, VERCEL } = parsed.data;
  const source = CLIENT_IP_SOURCE ?? (VERCEL === '1' ? 'vercel' : 'xff');
  if (source === 'xff') return { source, trustedHops: TRUSTED_PROXY_HOPS };
  return { source };
}

const firstEntry = (value: string | null) => value?.split(',')[0]?.trim() || null;

export function readClientIp(headers: Headers, policy: ClientIpPolicy): string {
  switch (policy.source) {
    case 'vercel':
      return (
        firstEntry(headers.get('x-vercel-forwarded-for')) ??
        firstEntry(headers.get('x-real-ip')) ??
        UNKNOWN_IP
      );
    case 'xff': {
      const hops = (headers.get('x-forwarded-for') ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      return hops[hops.length - policy.trustedHops] ?? UNKNOWN_IP;
    }
    case 'none':
      return UNKNOWN_IP;
  }
}
