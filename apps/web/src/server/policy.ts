import { and, eq, schema, type AppDatabase } from '@gocattalog/db';
import type { UserRole } from '@gocattalog/domain';

/**
 * Política de autorización: la fuente de verdad de qué puede hacer cada rol. Los guards de
 * tRPC y los procedimientos la aplican SIEMPRE en el servidor.
 *
 * Alcances:
 *  - all            → cualquier tenant (admin de plataforma)
 *  - own_tenant     → solo el tenant_id del usuario
 *  - linked_tenants → tenants con designer_link APROBADO (solo lectura)
 *  - own_account    → solo su propia cuenta
 *  - none           → prohibido
 */
export type Scope = 'all' | 'own_tenant' | 'linked_tenants' | 'own_account' | 'none';

export const PERMISSIONS = {
  'auth.session': {
    label: 'Sesión propia (auth.me, auth.logout)',
    admin: 'own_account',
    manufacturer: 'own_account',
    dealer: 'own_account',
    designer: 'own_account',
  },
  'tenant.data.read': {
    label: 'Leer datos de un tenant (catálogo, cotizaciones…)',
    admin: 'all',
    manufacturer: 'own_tenant',
    dealer: 'own_tenant',
    designer: 'linked_tenants',
  },
  'catalog.trade_price.read': {
    label: 'Ver precio trade exacto (catalog.productPrice)',
    admin: 'all',
    manufacturer: 'own_tenant',
    dealer: 'own_tenant',
    designer: 'linked_tenants',
  },
  'designer_link.approve': {
    label: 'Aprobar vínculo de diseñador (designerLinks.approve)',
    admin: 'all',
    manufacturer: 'own_tenant',
    dealer: 'own_tenant',
    designer: 'none',
  },
  'designer_link.request': {
    label: 'Solicitar vínculo / aceptar invitación (designerLinks.request…)',
    admin: 'none',
    manufacturer: 'none',
    dealer: 'none',
    designer: 'own_account',
  },
  'designer_link.manage': {
    label: 'Política de vínculos, invitaciones y rechazos (designerLinks.reject…)',
    admin: 'all',
    manufacturer: 'own_tenant',
    dealer: 'own_tenant',
    designer: 'none',
  },
  'quote.formal.submit': {
    label: 'Enviar cotización formal (quotes.submitFormal)',
    admin: 'none',
    manufacturer: 'none',
    dealer: 'none',
    designer: 'linked_tenants',
  },
  'quote.direct_purchase': {
    label: 'Compra directa con pago (quotes.purchase)',
    admin: 'none',
    manufacturer: 'none',
    dealer: 'none',
    designer: 'linked_tenants',
  },
  'cart.manage': {
    label: 'Carrito propio (cart.*)',
    admin: 'none',
    manufacturer: 'none',
    dealer: 'none',
    designer: 'own_account',
  },
  'tenant.service_pricing.manage': {
    label: 'Tarifas del servicio logístico (servicePricing.*, panel → Logística)',
    admin: 'none',
    manufacturer: 'own_tenant',
    dealer: 'none',
    designer: 'none',
  },
  'specialist_inquiry.create': {
    label: '"Hablar con un especialista" (specialist.create)',
    admin: 'none',
    manufacturer: 'none',
    dealer: 'none',
    designer: 'own_account',
  },
  'specialist_inquiry.manage': {
    label: 'Bandeja de consultas de especialista (specialist.inbox / markAnswered)',
    admin: 'none',
    manufacturer: 'own_tenant',
    dealer: 'own_tenant',
    designer: 'none',
  },
  'catalog.manage': {
    label: 'Administración del catálogo propio (catalogAdmin.*)',
    admin: 'none',
    manufacturer: 'own_tenant',
    dealer: 'none',
    designer: 'none',
  },
  'tenant.onboarding': {
    label: 'Wizard de onboarding del fabricante (onboarding.*)',
    admin: 'none',
    manufacturer: 'own_tenant',
    dealer: 'none',
    designer: 'none',
  },
  'user.role.change': {
    label: 'Cambiar rol de un usuario (admin.setUserRole)',
    admin: 'all',
    manufacturer: 'none',
    dealer: 'none',
    designer: 'none',
  },
  'admin.impersonate': {
    label: '"Entrar como" otro usuario (Prompt 25)',
    admin: 'all',
    manufacturer: 'none',
    dealer: 'none',
    designer: 'none',
  },
} as const satisfies Record<string, { label: string } & Record<UserRole, Scope>>;

export type Permission = keyof typeof PERMISSIONS;

export const scopeOf = (permission: Permission, role: UserRole): Scope =>
  PERMISSIONS[permission][role];

export interface Actor {
  id: string;
  role: UserRole;
  tenantId: string | null;
}

/**
 * Acceso de un actor a un tenant concreto:
 *  - full   → admin, o miembro (manufacturer/dealer) de ESE tenant
 *  - linked → diseñador con vínculo aprobado y cuenta no suspendida/rechazada
 *  - none   → todo lo demás
 */
export type TenantAccess = 'full' | 'linked' | 'none';

export async function resolveTenantAccess(
  db: AppDatabase,
  actor: Actor,
  tenantId: string,
): Promise<TenantAccess> {
  if (actor.role === 'admin') return 'full';
  if (actor.role === 'manufacturer' || actor.role === 'dealer') {
    return actor.tenantId !== null && actor.tenantId === tenantId ? 'full' : 'none';
  }
  const { designers, designerLinks } = schema;
  const rows = await db
    .select({ designerStatus: designers.status })
    .from(designerLinks)
    .innerJoin(designers, eq(designers.id, designerLinks.designerId))
    .where(
      and(
        eq(designers.userId, actor.id),
        eq(designerLinks.tenantId, tenantId),
        eq(designerLinks.status, 'approved'),
      ),
    )
    .limit(1);
  const status = rows[0]?.designerStatus;
  return status !== undefined && isActiveDesignerStatus(status) ? 'linked' : 'none';
}

/** Un diseñador suspendido o rechazado no obtiene acceso ni nuevos vínculos aprobados. */
export const isActiveDesignerStatus = (status: string) =>
  status === 'pending' || status === 'verified';

/** Precio trade exacto: solo con acceso total o vínculo aprobado. */
export const canViewTradePrices = (access: TenantAccess) => access !== 'none';

/** Cotización formal: solo un diseñador con vínculo APROBADO a ese tenant (Prompt 09.5). */
export const canSubmitFormalQuote = (access: TenantAccess) => access === 'linked';
