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
  /** Prompt 09.5: rechazo por fraude, sin posibilidad de volver a solicitar. */
  'definitively_rejected',
  'revoked',
]);

/** Qué pide el tenant al diseñador antes de solicitar el vínculo (Prompt 09.5). */
export const linkRequirements = pgEnum('link_requirements', [
  'basic',
  'basic_optional_evidence',
  'evidence_required',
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

/**
 * asset_type dejó de ser enum en la migración 0006: ahora es la tabla de referencia
 * `asset_types` (vocabulario que crece por INSERT). Ver reference.ts.
 */

export const assetStatus = pgEnum('asset_status', ['available', 'pending']);

export const catalogChangeStatus = pgEnum('catalog_change_status', [
  'pending',
  'approved',
  'rejected',
  'applied',
]);

/** Importación de catálogo (Prompt 08). */
export const catalogVersionStatus = pgEnum('catalog_version_status', [
  'processing',
  'ready',
  'failed',
]);

export const catalogImportItemStatus = pgEnum('catalog_import_item_status', [
  'pending',
  'approved',
  'rejected',
]);

/** Actualización de catálogo (Prompt 09): tipo de diferencia de cada ítem. */
export const catalogChangeKind = pgEnum('catalog_change_kind', [
  'new',
  'modified',
  'discontinued',
  'unchanged',
]);

/**
 * Estados de cotización. Carrito (Prompt 21): draft → submitted (cotización B2B) → approved, o
 * draft → ordered (compra directa B2C). `sent`/`accepted` quedan como valores heredados sin uso.
 */
export const quoteStatus = pgEnum('quote_status', [
  'draft',
  'submitted',
  'approved',
  'ordered',
  'sent',
  'accepted',
  'rejected',
  'expired',
  'cancelled',
]);

/** Camino del checkout (Prompt 21): cotización formal o compra directa. */
export const quoteOrderType = pgEnum('quote_order_type', ['quote', 'direct_purchase']);

/**
 * Servicio logístico de la cotización (Prompt 22): drop-off (incluido), full service (armar en
 * sitio) o white glove (dejar listo para foto). Reemplaza a quotes.requires_installation.
 */
export const serviceTier = pgEnum('service_tier', ['dropoff', 'full_service', 'white_glove']);

/** Consulta "Hablar con un especialista" (Prompt 22). */
export const specialistInquiryStatus = pgEnum('specialist_inquiry_status', [
  'open',
  'answered',
  'closed',
]);

export const addonType = pgEnum('addon_type', ['seo', 'marketing', 'google_business', 'other']);

export const addonStatus = pgEnum('addon_status', [
  'requested',
  'paid',
  'in_progress',
  'completed',
  'cancelled',
]);
