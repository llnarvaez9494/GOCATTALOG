export const APP_NAME = 'Gocattalog';

export { healthStatusSchema, type HealthStatus } from './health';
export { tenantSlugSchema, type TenantSlug } from './tenant';

// PRUEBA CI: error de tipo deliberado. Este PR debe quedar en rojo y no poder mergearse.
export const ciBlockCheck: number = 'esto no es un número';
