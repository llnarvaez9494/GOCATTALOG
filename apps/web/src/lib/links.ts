import { trpcErrorOf } from './trpc';

/** Códigos del servidor que tienen texto propio en `links.error.*`. */
const KNOWN = new Set([
  'LINK_TENANT_NOT_AVAILABLE',
  'DESIGNER_NOT_ACTIVE',
  'LINK_REQUIREMENTS_NOT_MET',
  'LINK_EVIDENCE_FILE_NOT_FOUND',
  'LINK_NOT_CORRECTED',
  'LINK_DEFINITIVELY_REJECTED',
  'LINK_MAX_ATTEMPTS',
  'LINK_TOO_SOON',
  'LINK_ALREADY_PENDING',
  'LINK_ALREADY_APPROVED',
  'LINK_REVOKED',
  'LINK_INVALID_TRANSITION',
  'LINK_INVITATION_INVALID',
]);

/** Clave de `links.error.*` para un error de tRPC (o `generic`). */
export function linkErrorKey(error: unknown): string {
  const { message } = trpcErrorOf(error);
  return KNOWN.has(message) ? message : 'generic';
}

export function formatDate(value: Date | string | null | undefined, locale: string): string {
  if (!value) return '';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  );
}

export const STATUS_VARIANT = {
  pending: 'warning',
  approved: 'success',
  rejected: 'outline',
  definitively_rejected: 'danger',
  revoked: 'muted',
} as const;
