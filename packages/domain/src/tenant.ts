import { z } from 'zod';

/**
 * Identificador público de un tenant (empresa cliente: fabricante, dealer, rep group…).
 * Se usa en subdominios/URLs, por eso solo admite minúsculas, dígitos y guiones.
 */
export const tenantSlugSchema = z
  .string()
  .trim()
  .min(3)
  .max(63)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug inválido: usa minúsculas, dígitos y guiones');

export type TenantSlug = z.infer<typeof tenantSlugSchema>;
