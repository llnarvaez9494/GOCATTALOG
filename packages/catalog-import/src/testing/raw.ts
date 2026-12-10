import type { RawProduct } from '@gocattalog/domain';

/** Producto en bruto vacío (para armar casos de prueba campo por campo). */
export const emptyRawProduct = (): RawProduct => ({
  page: 1,
  sku: null,
  name: null,
  category: null,
  type: null,
  collection: null,
  price: null,
  currency: null,
  dimensions: null,
  materials: null,
  certifications: [],
  leadTime: null,
  warranty: null,
  countryOfOrigin: null,
  weightCapacity: null,
  excerpt: null,
});
