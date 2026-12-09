export const APP_NAME = 'Gocattalog';

export {
  USER_ROLES,
  TENANT_ROLES,
  userRoleSchema,
  isTenantRole,
  emailSchema,
  passwordSchema,
  extractEmailDomain,
  isFreeMailDomain,
  type UserRole,
  type TenantRole,
} from './auth';
export { healthStatusSchema, type HealthStatus } from './health';
export { tenantSlugSchema, type TenantSlug } from './tenant';
