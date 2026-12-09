import { z } from 'zod';

/** Roles de usuario (coinciden con el enum `user_role` de la base). */
export const USER_ROLES = ['admin', 'manufacturer', 'dealer', 'designer'] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

/** Roles que pertenecen a un tenant (tenant_id obligatorio). */
export const TENANT_ROLES = ['manufacturer', 'dealer'] as const satisfies readonly UserRole[];
export type TenantRole = (typeof TENANT_ROLES)[number];

export const isTenantRole = (role: UserRole): role is TenantRole =>
  (TENANT_ROLES as readonly UserRole[]).includes(role);

/** Email normalizado (sin espacios, en minúsculas). */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: 'Correo electrónico inválido' }));

/**
 * Contraseña: mínimo 10 caracteres; máximo 72 porque Supabase Auth (bcrypt) ignora lo
 * que pase de 72 bytes y aceptarlo daría una falsa sensación de seguridad.
 */
export const passwordSchema = z
  .string()
  .min(10, { error: 'La contraseña debe tener al menos 10 caracteres' })
  .refine((value) => new TextEncoder().encode(value).length <= 72, {
    error: 'La contraseña no puede superar 72 bytes',
  });

/**
 * Dominio del correo (lo que va después de la última @), en minúsculas y sin punto final.
 * Se guarda en users.email_domain para la política de aprobación instantánea por dominio
 * corporativo (Prompt 09.5). Lanza si el correo no es válido.
 */
export function extractEmailDomain(email: string): string {
  const normalized = emailSchema.parse(email);
  const at = normalized.lastIndexOf('@');
  const domain = normalized.slice(at + 1).replace(/\.$/, '');
  if (!domain.includes('.')) {
    throw new Error('El correo no tiene un dominio válido');
  }
  return domain;
}

/**
 * Proveedores de correo gratuito: su dominio NO identifica a una empresa, así que nunca
 * debe habilitar la aprobación instantánea por dominio corporativo (Prompt 09.5).
 */
const FREE_MAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'mail.com',
  'zoho.com',
  'yandex.com',
]);

export const isFreeMailDomain = (domain: string): boolean =>
  FREE_MAIL_DOMAINS.has(domain.toLowerCase());
