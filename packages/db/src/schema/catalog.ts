import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  char,
  foreignKey,
  index,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, currency, id, isCurrency, tenantId, timestamptz } from './_shared';
import {
  assetStatus,
  catalogChangeStatus,
  catalogChangeKind,
  catalogImportItemStatus,
  catalogVersionStatus,
  certificationStatus,
  dataStatus,
  productAvailability,
  productStatus,
} from './enums';
import {
  PENDABLE_COM_FIELDS,
  PENDABLE_PRODUCT_FIELDS,
  PENDABLE_SPEC_FIELDS,
  pendingFieldsSql,
} from './pending';
import { assetTypes, certificationStandards, officeCategories } from './reference';
import { tenants, users } from './tenancy';

/**
 * Productos (SKU padre). Soft delete con deleted_at: nunca se borran físicamente mientras
 * existan cotizaciones que los referencien (las FKs desde quote_items son RESTRICT).
 * UNIQUE (tenant_id, id) permite FKs compuestas que garantizan que los hijos pertenecen
 * al mismo tenant que el producto.
 */
export const products = pgTable(
  'products',
  {
    id: id(),
    tenantId: tenantId(),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    officeCategory: text('office_category').notNull(),
    type: text('type'),
    style: text('style'),
    collectionCode: text('collection_code'),
    basePrice: numeric('base_price', { precision: 12, scale: 2, mode: 'string' }).notNull(),
    currency: currency(),
    enterpriseThreshold: integer('enterprise_threshold').notNull().default(10),
    availability: productAvailability('availability').notNull().default('made_to_order'),
    leadTimeWeeks: integer('lead_time_weeks'),
    /** Extremo superior del rango de entrega ("6-8 semanas"); null = plazo único. */
    leadTimeMaxWeeks: integer('lead_time_max_weeks'),
    availabilityUpdatedAt: timestamptz('availability_updated_at'),
    /** Ficha del diseñador (Prompt 13). NULL = "pendiente / solicitar al fabricante". */
    designerName: text('designer_name'),
    description: text('description'),
    /** Características clave: lista de textos cortos. */
    keyFeatures: jsonb('key_features').$type<string[]>(),
    /** Hasta cuándo vale el precio publicado. */
    priceValidUntil: date('price_valid_until', { mode: 'string' }),
    madeToMeasure: boolean('made_to_measure').notNull().default(false),
    status: productStatus('status').notNull().default('draft'),
    directPurchaseEnabled: boolean('direct_purchase_enabled').notNull().default(false),
    mainImageUrl: text('main_image_url'),
    /** Generada: columnas vacías = "pendiente / solicitar al fabricante" (ver pending.ts). */
    pendingFields: text('pending_fields')
      .array()
      .notNull()
      .generatedAlwaysAs(pendingFieldsSql(PENDABLE_PRODUCT_FIELDS)),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'products_tenant_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.officeCategory],
      foreignColumns: [officeCategories.code],
      name: 'products_office_category_fk',
    })
      .onDelete('restrict')
      .onUpdate('cascade'),
    unique('products_tenant_id_uq').on(t.tenantId, t.id),
    uniqueIndex('products_tenant_sku_live_uq')
      .on(t.tenantId, t.sku)
      .where(sql`${t.deletedAt} is null`),
    index('products_tenant_category_idx').on(t.tenantId, t.officeCategory),
    index('products_tenant_status_idx').on(t.tenantId, t.status),
    check('products_base_price_ck', sql`${t.basePrice} >= 0`),
    check('products_currency_ck', isCurrency(t.currency)),
    check('products_enterprise_threshold_ck', sql`${t.enterpriseThreshold} > 0`),
    check('products_lead_time_ck', sql`${t.leadTimeWeeks} is null or ${t.leadTimeWeeks} >= 0`),
    check(
      'products_lead_time_max_ck',
      sql`${t.leadTimeMaxWeeks} is null or (${t.leadTimeWeeks} is not null and ${t.leadTimeMaxWeeks} >= ${t.leadTimeWeeks})`,
    ),
    check(
      'products_key_features_ck',
      sql`${t.keyFeatures} is null or jsonb_typeof(${t.keyFeatures}) = 'array'`,
    ),
  ],
).enableRLS();

export const productVariants = pgTable(
  'product_variants',
  {
    id: id(),
    tenantId: tenantId(),
    productId: uuid('product_id').notNull(),
    optionsJson: jsonb('options_json').notNull().default({}),
    priceDelta: numeric('price_delta', { precision: 12, scale: 2, mode: 'string' })
      .notNull()
      .default('0'),
    imageUrl: text('image_url'),
    available: boolean('available').notNull().default(true),
    /**
     * Quick-ship de esta configuración (Prompt 17). NULL = hereda el del producto
     * (product_specs.quickship); false = esta variante no sale en quick-ship.
     */
    quickship: boolean('quickship'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'product_variants_product_fk',
    }).onDelete('cascade'),
    unique('product_variants_tenant_product_id_uq').on(t.tenantId, t.productId, t.id),
    index('product_variants_tenant_product_idx').on(t.tenantId, t.productId),
  ],
).enableRLS();

/**
 * Ficha técnica 1:1 con el producto. `pending_fields` (generada) hace explícito lo que falta;
 * `status = 'complete'` exige los campos obligatorios (los opcionales pueden seguir pendientes).
 * Un NULL nunca significa "no": significa "pendiente / solicitar al fabricante".
 */
export const productSpecs = pgTable(
  'product_specs',
  {
    id: id(),
    tenantId: tenantId(),
    productId: uuid('product_id').notNull(),
    status: dataStatus('status').notNull().default('pending'),
    pendingFields: text('pending_fields')
      .array()
      .notNull()
      .generatedAlwaysAs(pendingFieldsSql(PENDABLE_SPEC_FIELDS)),
    dimensionsJson: jsonb('dimensions_json'),
    materialsJson: jsonb('materials_json'),
    warrantyYears: integer('warranty_years'),
    countryOfOrigin: char('country_of_origin', { length: 2 }),
    moq: integer('moq'),
    packagingJson: jsonb('packaging_json'),
    installationRequired: boolean('installation_required'),
    careNotes: text('care_notes'),
    weightCapacityLbs: integer('weight_capacity_lbs'),
    adjustableHeightRange: jsonb('adjustable_height_range'),
    cableManagement: boolean('cable_management'),
    cableManagementType: text('cable_management_type'),
    quickship: boolean('quickship'),
    quickshipLeadTimeDays: integer('quickship_lead_time_days'),
    baaTaaCompliant: boolean('baa_taa_compliant'),
    /** Plazos y condiciones comerciales (texto libre). */
    terms: text('terms'),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'product_specs_product_fk',
    }).onDelete('cascade'),
    unique('product_specs_product_uq').on(t.productId),
    index('product_specs_tenant_status_idx').on(t.tenantId, t.status),
    check(
      'product_specs_complete_ck',
      sql`${t.status} = 'pending' or (
        ${t.dimensionsJson} is not null
        and ${t.materialsJson} is not null
        and ${t.warrantyYears} is not null
        and ${t.countryOfOrigin} is not null
        and ${t.installationRequired} is not null
        and ${t.cableManagement} is not null
        and ${t.quickship} is not null
        and ${t.baaTaaCompliant} is not null
      )`,
    ),
    check(
      'product_specs_quickship_ck',
      sql`${t.quickship} is not true or ${t.quickshipLeadTimeDays} is not null`,
    ),
    check(
      'product_specs_cable_type_ck',
      sql`${t.cableManagement} is not false or ${t.cableManagementType} is null`,
    ),
  ],
).enableRLS();

export const productCertifications = pgTable(
  'product_certifications',
  {
    id: id(),
    tenantId: tenantId(),
    productId: uuid('product_id').notNull(),
    standard: text('standard').notNull(),
    status: certificationStatus('status').notNull().default('pending'),
    documentUrl: text('document_url'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'product_certifications_product_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.standard],
      foreignColumns: [certificationStandards.code],
      name: 'product_certifications_standard_fk',
    })
      .onDelete('restrict')
      .onUpdate('cascade'),
    unique('product_certifications_product_standard_uq').on(t.productId, t.standard),
    index('product_certifications_tenant_product_idx').on(t.tenantId, t.productId),
    check(
      'product_certifications_document_ck',
      sql`${t.status} <> 'certified' or ${t.documentUrl} is not null`,
    ),
  ],
).enableRLS();

export const productAssets = pgTable(
  'product_assets',
  {
    id: id(),
    tenantId: tenantId(),
    productId: uuid('product_id').notNull(),
    type: text('type').notNull(),
    fileUrl: text('file_url'),
    /** Nombre visible del archivo (o del enlace). */
    fileName: text('file_name'),
    /** Solo price_list: fecha de vigencia. */
    effectiveDate: date('effective_date', { mode: 'string' }),
    status: assetStatus('status').notNull().default('pending'),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'product_assets_product_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.type],
      foreignColumns: [assetTypes.code],
      name: 'product_assets_type_fk',
    })
      .onDelete('restrict')
      .onUpdate('cascade'),
    index('product_assets_tenant_product_idx').on(t.tenantId, t.productId),
    /** Un slot por tipo de asset y producto. */
    uniqueIndex('product_assets_tenant_product_type_uq').on(t.tenantId, t.productId, t.type),
    check('product_assets_file_ck', sql`${t.status} <> 'available' or ${t.fileUrl} is not null`),
    check(
      'product_assets_effective_date_ck',
      sql`${t.effectiveDate} is null or ${t.type} = 'price_list'`,
    ),
    check(
      'product_assets_price_list_ck',
      sql`${t.type} <> 'price_list' or ${t.status} <> 'available' or ${t.effectiveDate} is not null`,
    ),
  ],
).enableRLS();

/** COM (Customer's Own Material): si el producto acepta tela del cliente. */
export const productCom = pgTable(
  'product_com',
  {
    id: id(),
    tenantId: tenantId(),
    productId: uuid('product_id').notNull(),
    accepts: boolean('accepts').notNull().default(false),
    minYards: numeric('min_yards', { precision: 6, scale: 2, mode: 'string' }),
    extraLeadTimeDays: integer('extra_lead_time_days'),
    /**
     * Cargo extra por unidad con COM (Prompt 17). NULL = el fabricante no lo informó
     * (el configurador lo muestra como pendiente); 0 = sin cargo.
     */
    upcharge: numeric('upcharge', { precision: 12, scale: 2, mode: 'string' }),
    /** Muestrario de telas: null = pendiente, [] = sin swatches. */
    swatchesJson: jsonb('swatches_json'),
    pendingFields: text('pending_fields')
      .array()
      .notNull()
      .generatedAlwaysAs(pendingFieldsSql(PENDABLE_COM_FIELDS)),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'product_com_product_fk',
    }).onDelete('cascade'),
    unique('product_com_product_uq').on(t.productId),
    index('product_com_tenant_product_idx').on(t.tenantId, t.productId),
    check('product_com_min_yards_ck', sql`${t.minYards} is null or ${t.minYards} > 0`),
    check('product_com_upcharge_ck', sql`${t.upcharge} is null or ${t.upcharge} >= 0`),
  ],
).enableRLS();

/** Versión de catálogo cargada (archivo fuente). Soft delete con deleted_at. */
export const catalogVersions = pgTable(
  'catalog_versions',
  {
    id: id(),
    tenantId: tenantId(),
    sourceFileUrl: text('source_file_url').notNull(),
    /** Importación (Prompt 08): estado del procesamiento del archivo. */
    status: catalogVersionStatus('status').notNull().default('processing'),
    stage: text('stage').notNull().default('queued'),
    progress: smallint('progress').notNull().default(0),
    fileName: text('file_name'),
    fileKind: text('file_kind'),
    fileSizeBytes: integer('file_size_bytes'),
    createdBy: uuid('created_by'),
    failureReason: text('failure_reason'),
    failureDetail: text('failure_detail'),
    itemCount: integer('item_count').notNull().default(0),
    extractor: text('extractor'),
    extractionCostUsd: numeric('extraction_cost_usd', { precision: 10, scale: 4 })
      .notNull()
      .default('0'),
    attempts: smallint('attempts').notNull().default(0),
    startedAt: timestamptz('started_at'),
    finishedAt: timestamptz('finished_at'),
    /** Prompt 09: full = catálogo completo (detecta descontinuados), partial = solo algunos. */
    scope: text('scope').notNull().default('partial'),
    rolledBackAt: timestamptz('rolled_back_at'),
    rolledBackBy: uuid('rolled_back_by'),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'catalog_versions_tenant_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.createdBy],
      foreignColumns: [users.id],
      name: 'catalog_versions_created_by_fk',
    }).onDelete('set null'),
    foreignKey({
      columns: [t.rolledBackBy],
      foreignColumns: [users.id],
      name: 'catalog_versions_rolled_back_by_fk',
    }).onDelete('set null'),
    unique('catalog_versions_tenant_id_uq').on(t.tenantId, t.id),
    index('catalog_versions_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('catalog_versions_tenant_status_idx').on(t.tenantId, t.status),
    check(
      'catalog_versions_file_kind_ck',
      sql`${t.fileKind} is null or ${t.fileKind} in ('xlsx', 'csv', 'pdf')`,
    ),
    check(
      'catalog_versions_stage_ck',
      sql`${t.stage} in ('queued', 'reading', 'extracting', 'saving', 'done')`,
    ),
    check('catalog_versions_progress_ck', sql`${t.progress} between 0 and 100`),
    check(
      'catalog_versions_failure_ck',
      sql`(${t.status} = 'failed') = (${t.failureReason} is not null)`,
    ),
    check(
      'catalog_versions_failure_reason_ck',
      sql`${t.failureReason} is null or ${t.failureReason} in ('corrupt_file', 'encrypted_pdf', 'no_text', 'unrecognized_columns', 'no_products', 'too_many_rows', 'file_missing', 'extraction_unavailable', 'timeout', 'queue_unavailable', 'internal_error')`,
    ),
    check(
      'catalog_versions_finished_ck',
      sql`${t.status} = 'processing' or ${t.finishedAt} is not null`,
    ),
    check('catalog_versions_cost_ck', sql`${t.extractionCostUsd} >= 0`),
    check('catalog_versions_scope_ck', sql`${t.scope} in ('full', 'partial')`),
    check(
      'catalog_versions_rolled_back_ck',
      sql`${t.rolledBackAt} is null or ${t.status} = 'ready'`,
    ),
  ],
).enableRLS();

/**
 * Bandeja de propuestas: cada producto extraído de un archivo, pendiente de revisión.
 * Al aprobarlo se crea el producto real (draft) y queda enlazado en `product_id`.
 */
export const catalogImportItems = pgTable(
  'catalog_import_items',
  {
    id: id(),
    tenantId: tenantId(),
    versionId: uuid('version_id').notNull(),
    sort: integer('sort').notNull(),
    /** {kind:'pdf',page} | {kind:'sheet',sheet,row} | {kind:'csv',row} */
    sourceRef: jsonb('source_ref').notNull(),
    sourceExcerpt: text('source_excerpt'),
    /** Propuesta: formulario de producto parcial (ImportProposal). */
    data: jsonb('data').notNull(),
    detectedCertifications: jsonb('detected_certifications').notNull().default([]),
    warnings: text('warnings')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    status: catalogImportItemStatus('status').notNull().default('pending'),
    productId: uuid('product_id'),
    /** Último resultado de aprobación que no creó producto (sku_exists, incomplete…). */
    error: text('error'),
    decidedAt: timestamptz('decided_at'),
    decidedBy: uuid('decided_by'),
    /** Prompt 09: diferencia contra el catálogo vigente (product_id = producto comparado). */
    changeKind: catalogChangeKind('change_kind').notNull().default('new'),
    /** FieldChange[]: {field, before, after} por campo que cambia. */
    changes: jsonb('changes').notNull().default([]),
    /** Anomaly[]: {rule, severity, field, detail}. */
    anomalies: jsonb('anomalies').notNull().default([]),
    /** Campos que el archivo sí traía (un campo ausente no es un cambio). */
    presentFields: text('present_fields')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** ProductSnapshot del producto al comparar. */
    baseSnapshot: jsonb('base_snapshot'),
    baseProductUpdatedAt: timestamptz('base_product_updated_at'),
    /** updated_at que dejó la aprobación (deshacer solo si nadie lo tocó después). */
    appliedProductUpdatedAt: timestamptz('applied_product_updated_at'),
    revertedAt: timestamptz('reverted_at'),
    revertedBy: uuid('reverted_by'),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.versionId],
      foreignColumns: [catalogVersions.tenantId, catalogVersions.id],
      name: 'catalog_import_items_version_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'catalog_import_items_product_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.decidedBy],
      foreignColumns: [users.id],
      name: 'catalog_import_items_decided_by_fk',
    }).onDelete('set null'),
    foreignKey({
      columns: [t.revertedBy],
      foreignColumns: [users.id],
      name: 'catalog_import_items_reverted_by_fk',
    }).onDelete('set null'),
    unique('catalog_import_items_version_sort_uq').on(t.versionId, t.sort),
    unique('catalog_import_items_tenant_id_uq').on(t.tenantId, t.id),
    index('catalog_import_items_tenant_version_idx').on(t.tenantId, t.versionId, t.status),
    index('catalog_import_items_tenant_product_idx').on(t.tenantId, t.productId),
    check(
      'catalog_import_items_approved_ck',
      sql`${t.status} <> 'approved' or (${t.productId} is not null and ${t.appliedProductUpdatedAt} is not null)`,
    ),
    check(
      'catalog_import_items_kind_product_ck',
      sql`${t.changeKind} = 'new' or ${t.productId} is not null`,
    ),
    check(
      'catalog_import_items_new_product_ck',
      sql`${t.changeKind} <> 'new' or ${t.status} = 'approved' or ${t.productId} is null`,
    ),
    check(
      'catalog_import_items_base_ck',
      sql`${t.changeKind} = 'new' or (${t.baseSnapshot} is not null and ${t.baseProductUpdatedAt} is not null)`,
    ),
    check(
      'catalog_import_items_reverted_ck',
      sql`${t.revertedAt} is null or ${t.status} = 'approved'`,
    ),
    check(
      'catalog_import_items_decided_ck',
      sql`${t.status} = 'pending' or ${t.decidedAt} is not null`,
    ),
    check('catalog_import_items_sort_ck', sql`${t.sort} >= 0`),
  ],
).enableRLS();

export const catalogChanges = pgTable(
  'catalog_changes',
  {
    id: id(),
    tenantId: tenantId(),
    versionId: uuid('version_id').notNull(),
    productId: uuid('product_id'),
    field: text('field').notNull(),
    oldValue: jsonb('old_value'),
    newValue: jsonb('new_value'),
    status: catalogChangeStatus('status').notNull().default('pending'),
    /** Prompt 09: ítem de la bandeja que aplicó el cambio (historial para deshacer). */
    itemId: uuid('item_id'),
    revertedAt: timestamptz('reverted_at'),
    revertedBy: uuid('reverted_by'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.versionId],
      foreignColumns: [catalogVersions.tenantId, catalogVersions.id],
      name: 'catalog_changes_version_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
      name: 'catalog_changes_product_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.tenantId, t.itemId],
      foreignColumns: [catalogImportItems.tenantId, catalogImportItems.id],
      name: 'catalog_changes_item_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.revertedBy],
      foreignColumns: [users.id],
      name: 'catalog_changes_reverted_by_fk',
    }).onDelete('set null'),
    index('catalog_changes_tenant_version_idx').on(t.tenantId, t.versionId),
    index('catalog_changes_tenant_status_idx').on(t.tenantId, t.status),
    index('catalog_changes_tenant_item_idx').on(t.tenantId, t.itemId),
    check('catalog_changes_reverted_ck', sql`${t.revertedAt} is null or ${t.status} = 'applied'`),
  ],
).enableRLS();
