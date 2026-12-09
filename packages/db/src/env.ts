const SUPPORTED_PROTOCOLS = new Set(['postgres:', 'postgresql:']);

/**
 * Valida DATABASE_URL sin conectarse. Lanza un error claro si falta o no es Postgres.
 * Nunca incluye el valor en el mensaje (puede contener credenciales).
 */
export function parseDatabaseUrl(value: string | undefined): URL {
  if (value === undefined || value.trim() === '') {
    throw new Error('DATABASE_URL no está definida');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('DATABASE_URL no es una URL válida');
  }
  if (!SUPPORTED_PROTOCOLS.has(url.protocol)) {
    throw new Error('DATABASE_URL debe usar postgres:// o postgresql://');
  }
  return url;
}
