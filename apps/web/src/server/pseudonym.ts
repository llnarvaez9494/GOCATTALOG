import { createHmac } from 'node:crypto';

/**
 * Seudónimo estable de un dato personal (IP, correo) con HMAC-SHA256 y un secreto del
 * servidor (AUTH_HASH_SECRET). Sin el secreto no se puede revertir por fuerza bruta: un
 * sha256 simple de una IPv4 se invierte probando las 2^32 direcciones.
 * `purpose` separa dominios (la misma IP da valores distintos en audit y en rate limit).
 */
export function pseudonymize(secret: string, purpose: string, value: string): string {
  return createHmac('sha256', secret).update(`${purpose}:${value.toLowerCase()}`).digest('hex');
}
