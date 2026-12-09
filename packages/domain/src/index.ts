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
export {
  parseCssColor,
  isSupportedCssColor,
  relativeLuminance,
  contrastRatio,
  toCssRgb,
  toHex,
  mix,
  WCAG_AA_NORMAL,
  type Rgb,
} from './color';
export {
  brandingSchema,
  parseBranding,
  brandingToCssVars,
  readableForeground,
  accessibleTextColor,
  THEME_NEUTRALS,
  type Branding,
  type BrandingField,
  type ThemeCssVars,
} from './branding';
export {
  AVAILABILITY_CODES,
  STOCK_STATUS_CODES,
  ADDON_TYPE_CODES,
  OFFICE_CATEGORY_CODES,
  CERTIFICATION_CODES,
  CERTIFICATION_STATUS_CODES,
  LOCALES,
  DEFAULT_LOCALE,
  isLocale,
  type AvailabilityCode,
  type StockStatusCode,
  type AddonTypeCode,
  type OfficeCategoryCode,
  type CertificationCode,
  type CertificationStatusCode,
  type Locale,
} from './vocabulary';
