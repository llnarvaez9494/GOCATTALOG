import { and, eq, inArray, isNull, notInArray, schema, type AppDatabase } from '@gocattalog/db';
import {
  deriveSpecStatus,
  type AssetSlot,
  type ProductForm,
  type ProductStatusCode,
} from '@gocattalog/domain';

const {
  products,
  productSpecs,
  productCom,
  productVariants,
  productCertifications,
  productAssets,
  quoteItems,
} = schema;

/** Tablas hijas del producto (todas tienen tenant_id + product_id). */
type ScopedTable =
  | typeof productSpecs
  | typeof productCom
  | typeof productVariants
  | typeof productCertifications
  | typeof productAssets;

type Db = Pick<
  AppDatabase,
  'select' | 'selectDistinct' | 'insert' | 'update' | 'delete' | 'execute'
>;

/** Producto + ficha + COM + variantes + certificaciones + assets, como el formulario. */
export interface ProductAggregate {
  form: ProductForm;
  meta: {
    id: string;
    status: ProductStatusCode;
    updatedAt: string;
    createdAt: string;
    availabilityUpdatedAt: string | null;
    specStatus: 'complete' | 'pending';
    /** Lo que la base marca hoy como "pendiente / solicitar al fabricante". */
    pendingFields: { product: string[]; specs: string[]; com: string[] };
    /** Variantes usadas en cotizaciones: no se pueden quitar. */
    variantsInUse: string[];
  };
}

const num = (v: string | null) => (v === null ? null : Number(v));
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

function packagingText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const o = obj(v) as { notes?: unknown } | null;
  if (o && typeof o.notes === 'string') return o.notes;
  return JSON.stringify(v);
}

/** Carga el agregado de un producto del tenant (null si no existe o es de otro tenant). */
export async function loadAggregate(
  db: Db,
  tenantId: string,
  id: string,
): Promise<ProductAggregate | null> {
  const [p] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, id), eq(products.tenantId, tenantId), isNull(products.deletedAt)))
    .limit(1);
  if (!p) return null;
  const where = (t: ScopedTable) => and(eq(t.tenantId, tenantId), eq(t.productId, id));
  const [[specs], [com], variants, certs, assets] = await Promise.all([
    db.select().from(productSpecs).where(where(productSpecs)).limit(1),
    db.select().from(productCom).where(where(productCom)).limit(1),
    db
      .select()
      .from(productVariants)
      .where(where(productVariants))
      .orderBy(productVariants.createdAt, productVariants.id),
    db
      .select()
      .from(productCertifications)
      .where(where(productCertifications))
      .orderBy(productCertifications.standard),
    db.select().from(productAssets).where(where(productAssets)),
  ]);
  const inUse =
    variants.length === 0
      ? []
      : await db
          .selectDistinct({ id: quoteItems.variantId })
          .from(quoteItems)
          .where(
            inArray(
              quoteItems.variantId,
              variants.map((v) => v.id),
            ),
          );

  const form: ProductForm = {
    identification: {
      sku: p.sku,
      name: p.name,
      officeCategory: p.officeCategory,
      type: p.type,
      style: p.style,
      collectionCode: p.collectionCode,
      status: p.status === 'active' ? 'active' : 'draft',
    },
    commercial: {
      basePrice: Number(p.basePrice),
      currency: p.currency as ProductForm['commercial']['currency'],
      enterpriseThreshold: p.enterpriseThreshold,
      availability: p.availability,
      leadTimeWeeks: p.leadTimeWeeks,
      quickship: specs?.quickship ?? null,
      quickshipLeadTimeDays: specs?.quickship ? (specs.quickshipLeadTimeDays ?? null) : null,
      baaTaaCompliant: specs?.baaTaaCompliant ?? null,
      directPurchaseEnabled: p.directPurchaseEnabled,
    },
    visual: {
      mainImageUrl: p.mainImageUrl,
      variants: variants.map((v) => ({
        id: v.id,
        options: (obj(v.optionsJson) ?? {}) as Record<string, string | number | boolean>,
        priceDelta: Number(v.priceDelta),
        imageUrl: v.imageUrl,
        available: v.available,
      })),
    },
    technical: {
      dimensions: obj(specs?.dimensionsJson) as ProductForm['technical']['dimensions'],
      materials: obj(specs?.materialsJson) as ProductForm['technical']['materials'],
      weightCapacityLbs: specs?.weightCapacityLbs ?? null,
      heightRange: obj(specs?.adjustableHeightRange) as ProductForm['technical']['heightRange'],
      cableManagement: specs?.cableManagement ?? null,
      cableManagementType: specs?.cableManagement ? (specs.cableManagementType ?? null) : null,
    },
    compliance: {
      certifications: certs.map((c) => ({
        standard: c.standard as ProductForm['compliance']['certifications'][number]['standard'],
        status: c.status,
        documentUrl: c.documentUrl,
      })),
    },
    logistics: {
      acceptsCom: com?.accepts ?? false,
      comMinYards: com?.accepts ? num(com.minYards) : null,
      comExtraLeadTimeDays: com?.accepts ? (com.extraLeadTimeDays ?? null) : null,
      swatches: Array.isArray(com?.swatchesJson)
        ? (com.swatchesJson as ProductForm['logistics']['swatches'])
        : null,
    },
    specifications: {
      warrantyYears: specs?.warrantyYears ?? null,
      countryOfOrigin: specs?.countryOfOrigin ?? null,
      terms: specs?.terms ?? null,
      moq: specs?.moq ?? null,
      packaging: packagingText(specs?.packagingJson),
      installationRequired: specs?.installationRequired ?? null,
      careNotes: specs?.careNotes ?? null,
      madeToMeasure: p.madeToMeasure,
    },
    assets: assets.map((a): AssetSlot => ({
      type: a.type as AssetSlot['type'],
      url: a.fileUrl,
      status: a.status,
      fileName: a.fileName,
      effectiveDate: a.effectiveDate,
    })),
  };

  return {
    form,
    meta: {
      id: p.id,
      status: p.status,
      updatedAt: p.updatedAt.toISOString(),
      createdAt: p.createdAt.toISOString(),
      availabilityUpdatedAt: p.availabilityUpdatedAt?.toISOString() ?? null,
      specStatus: specs?.status ?? 'pending',
      pendingFields: {
        product: p.pendingFields,
        specs: specs?.pendingFields ?? [],
        com: com?.pendingFields ?? [],
      },
      variantsInUse: inUse.map((r) => r.id).filter((x): x is string => x !== null),
    },
  };
}

/* ───────── Escritura ───────── */

const money = (n: number) => n.toFixed(2);

const productValues = (form: ProductForm) => ({
  sku: form.identification.sku,
  name: form.identification.name,
  officeCategory: form.identification.officeCategory,
  type: form.identification.type,
  style: form.identification.style,
  collectionCode: form.identification.collectionCode,
  status: form.identification.status,
  basePrice: money(form.commercial.basePrice),
  currency: form.commercial.currency,
  enterpriseThreshold: form.commercial.enterpriseThreshold,
  availability: form.commercial.availability,
  leadTimeWeeks: form.commercial.leadTimeWeeks,
  directPurchaseEnabled: form.commercial.directPurchaseEnabled,
  madeToMeasure: form.specifications.madeToMeasure,
  mainImageUrl: form.visual.mainImageUrl,
});

const specValues = (form: ProductForm) => ({
  status: deriveSpecStatus(form),
  dimensionsJson: form.technical.dimensions,
  materialsJson: form.technical.materials,
  weightCapacityLbs: form.technical.weightCapacityLbs,
  adjustableHeightRange: form.technical.heightRange,
  cableManagement: form.technical.cableManagement,
  cableManagementType: form.technical.cableManagementType,
  quickship: form.commercial.quickship,
  quickshipLeadTimeDays: form.commercial.quickshipLeadTimeDays,
  baaTaaCompliant: form.commercial.baaTaaCompliant,
  warrantyYears: form.specifications.warrantyYears,
  countryOfOrigin: form.specifications.countryOfOrigin,
  terms: form.specifications.terms,
  moq: form.specifications.moq,
  packagingJson:
    form.specifications.packaging === null ? null : { notes: form.specifications.packaging },
  installationRequired: form.specifications.installationRequired,
  careNotes: form.specifications.careNotes,
});

const comValues = (form: ProductForm) => ({
  accepts: form.logistics.acceptsCom,
  minYards: form.logistics.comMinYards === null ? null : money(form.logistics.comMinYards),
  extraLeadTimeDays: form.logistics.comExtraLeadTimeDays,
  swatchesJson: form.logistics.swatches,
});

const assetValues = (a: AssetSlot, now: Date) => ({
  fileUrl: a.url,
  status: a.status,
  fileName: a.fileName,
  effectiveDate: a.effectiveDate,
  updatedAt: now,
});

/** Inserta el agregado completo (dentro de una transacción). Devuelve el id del producto. */
export async function insertAggregate(
  tx: Db,
  tenantId: string,
  form: ProductForm,
  now: Date,
): Promise<string> {
  const [row] = await tx
    .insert(products)
    .values({
      tenantId,
      ...productValues(form),
      availabilityUpdatedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: products.id });
  if (!row) throw new Error('No se pudo crear el producto');
  const productId = row.id;
  await tx
    .insert(productSpecs)
    .values({ tenantId, productId, ...specValues(form), updatedAt: now });
  await tx.insert(productCom).values({ tenantId, productId, ...comValues(form) });
  if (form.visual.variants.length > 0) {
    await tx.insert(productVariants).values(
      form.visual.variants.map((v, i) => ({
        tenantId,
        productId,
        createdAt: new Date(now.getTime() + i),
        optionsJson: v.options,
        priceDelta: money(v.priceDelta),
        imageUrl: v.imageUrl,
        available: v.available,
      })),
    );
  }
  if (form.compliance.certifications.length > 0) {
    await tx
      .insert(productCertifications)
      .values(form.compliance.certifications.map((c) => ({ tenantId, productId, ...c })));
  }
  if (form.assets.length > 0) {
    await tx
      .insert(productAssets)
      .values(
        form.assets.map((a) => ({ tenantId, productId, type: a.type, ...assetValues(a, now) })),
      );
  }
  return productId;
}

export class VariantNotFoundError extends Error {}
export class VariantInUseError extends Error {}

/** Reemplaza el agregado de un producto existente (fila bloqueada por el llamador). */
export async function updateAggregate(
  tx: Db,
  tenantId: string,
  productId: string,
  before: ProductForm,
  form: ProductForm,
  now: Date,
): Promise<void> {
  const availabilityChanged =
    before.commercial.availability !== form.commercial.availability ||
    before.commercial.leadTimeWeeks !== form.commercial.leadTimeWeeks;
  await tx
    .update(products)
    .set({
      ...productValues(form),
      updatedAt: now,
      ...(availabilityChanged ? { availabilityUpdatedAt: now } : {}),
    })
    .where(and(eq(products.tenantId, tenantId), eq(products.id, productId)));

  await tx
    .insert(productSpecs)
    .values({ tenantId, productId, ...specValues(form), updatedAt: now })
    .onConflictDoUpdate({
      target: productSpecs.productId,
      set: { ...specValues(form), updatedAt: now },
    });
  await tx
    .insert(productCom)
    .values({ tenantId, productId, ...comValues(form) })
    .onConflictDoUpdate({ target: productCom.productId, set: comValues(form) });

  // Variantes: las que traen id se actualizan, las nuevas se insertan, las que faltan se borran.
  const scope = (t: ScopedTable) => and(eq(t.tenantId, tenantId), eq(t.productId, productId));
  const existing = new Set(
    (
      await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(scope(productVariants))
    ).map((r) => r.id),
  );
  const keep = new Set<string>();
  for (const [i, v] of form.visual.variants.entries()) {
    const values = {
      optionsJson: v.options,
      priceDelta: money(v.priceDelta),
      imageUrl: v.imageUrl,
      available: v.available,
    };
    if (v.id) {
      if (!existing.has(v.id)) throw new VariantNotFoundError(v.id);
      keep.add(v.id);
      await tx
        .update(productVariants)
        .set(values)
        .where(and(scope(productVariants), eq(productVariants.id, v.id)));
    } else {
      // Las nuevas van al final (el orden de la lista es created_at).
      await tx
        .insert(productVariants)
        .values({ tenantId, productId, ...values, createdAt: new Date(now.getTime() + i) });
    }
  }
  const removed = [...existing].filter((id) => !keep.has(id));
  if (removed.length > 0) {
    const used = await tx
      .select({ id: quoteItems.variantId })
      .from(quoteItems)
      .where(and(eq(quoteItems.tenantId, tenantId), inArray(quoteItems.variantId, removed)))
      .limit(1);
    if (used.length > 0) throw new VariantInUseError();
    // Una variante usada en una cotización tiene FK RESTRICT → 23503 (lo traduce el router).
    await tx
      .delete(productVariants)
      .where(and(scope(productVariants), inArray(productVariants.id, removed)));
  }

  // Certificaciones: una por estándar.
  const standards = form.compliance.certifications.map((c) => c.standard);
  await tx
    .delete(productCertifications)
    .where(
      standards.length > 0
        ? and(scope(productCertifications), notInArray(productCertifications.standard, standards))
        : scope(productCertifications),
    );
  for (const c of form.compliance.certifications) {
    await tx
      .insert(productCertifications)
      .values({ tenantId, productId, ...c })
      .onConflictDoUpdate({
        target: [productCertifications.productId, productCertifications.standard],
        set: { status: c.status, documentUrl: c.documentUrl },
      });
  }

  // Assets: un slot por tipo.
  const types = form.assets.map((a) => a.type);
  await tx
    .delete(productAssets)
    .where(
      types.length > 0
        ? and(scope(productAssets), notInArray(productAssets.type, types))
        : scope(productAssets),
    );
  for (const a of form.assets) {
    await tx
      .insert(productAssets)
      .values({ tenantId, productId, type: a.type, ...assetValues(a, now) })
      .onConflictDoUpdate({
        target: [productAssets.tenantId, productAssets.productId, productAssets.type],
        set: assetValues(a, now),
      });
  }
}
