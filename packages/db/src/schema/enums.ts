import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * Enums de Postgres para conjuntos CERRADOS de flujo de trabajo.
 * Los vocabularios que crecen con la industria (categorías de oficina, estándares de
 * certificación) NO son enums: son tablas de referencia (ver reference.ts), así se
 * extienden con un INSERT y sin migración destructiva.
 */

export const userRole = pgEnum('user_role', ['admin', 'manufacturer', 'dealer', 'designer']);

export const approvalPolicy = pgEnum('approval_policy', ['manual', 'auto_verified_domain', 'auto']);

export const subscriptionStatus = pgEnum('subscription_status', [
  'active',
  'past_due',
  'canceled',
  'none',
]);

export const subscriptionPlan = pgEnum('subscription_plan', [
  'manufacturer_monthly',
  'manufacturer_annual',
  'dealer_monthly',
  'dealer_annual',
]);

export const designerStatus = pgEnum('designer_status', [
  'pending',
  'verified',
  'rejected',
  'suspended',
]);

export const premiumStatus = pgEnum('premium_status', ['free', 'premium']);

export const designerLinkStatus = pgEnum('designer_link_status', [
  'pending',
  'approved',
  'rejected',
  'revoked',
]);

export const productStatus = pgEnum('product_status', ['draft', 'active', 'discontinued']);

export const productAvailability = pgEnum('product_availability', [
  'in_stock',
  'made_to_order',
  'backorder',
  'discontinued',
]);

/** Estado explícito de completitud de datos: nunca un NULL ambiguo. */
export const dataStatus = pgEnum('data_status', ['pending', 'complete']);

export const certificationStatus = pgEnum('certification_status', [
  'certified',
  'pending',
  'not_applicable',
]);

export const assetType = pgEnum('asset_type', [
  'tear_sheet',
  'cet',
  'revit',
  'sketchup',
  'dwg',
  'bim',
  'white_bg_photo',
  '3d_model',
  'video',
  'manual',
  'presentation',
]);

export const assetStatus = pgEnum('asset_status', ['available', 'pending']);

export const catalogChangeStatus = pgEnum('catalog_change_status', [
  'pending',
  'approved',
  'rejected',
  'applied',
]);

export const quoteStatus = pgEnum('quote_status', [
  'draft',
  'submitted',
  'sent',
  'accepted',
  'rejected',
  'expired',
  'cancelled',
]);

export const addonType = pgEnum('addon_type', ['seo', 'marketing', 'google_business', 'other']);

export const addonStatus = pgEnum('addon_status', [
  'requested',
  'paid',
  'in_progress',
  'completed',
  'cancelled',
]);
