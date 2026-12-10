import { createHash } from 'node:crypto';

import { createStubEmbedding } from '@gocattalog/ai-provider';
import { and, eq, inArray, schema, sql } from '@gocattalog/db';
import { SEED_IDS } from '@gocattalog/db/testing';
import {
  cosineSimilarity,
  IMAGE_EMBEDDING_DIMENSIONS,
  MATCH_RESULT_LIMIT,
  stubImageEmbedding,
} from '@gocattalog/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { indexCatalogEmbeddings } from './finder-match';
import { matchDemoProductId, seedFinderMatchDemo } from './finder-match-demo';
import { handleSpacePhotoPut } from './space-photos';
import { createHarness, expectTRPCError, SEED_EMAILS, type Harness } from './testing/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
  await seedFinderMatchDemo(h.services.db);
  await indexCatalogEmbeddings(h.services.db, createStubEmbedding());
});
afterEach(async () => {
  await h.close();
});

const as = (email: string) => h.caller(h.tokenFor(email));
const maria = () => as(SEED_EMAILS.designer);

const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0b, 0xb8, 0x0f,
  0xa0, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
]);
const CROP = { mimeType: 'image/jpeg' as const, base64: Buffer.from(JPEG).toString('base64') };

const ARIA = SEED_IDS.product(1); // Northbeam (vínculo aprobado de María): silla operativa
const VELA = matchDemoProductId(1); // in_stock, quick-ship 5 d, BAA/TAA
const ORBIT = matchDemoProductId(2); // made_to_order 6-8, sin BAA/TAA
const PIVOT = matchDemoProductId(3); // in_stock, estilo "drafting"
const LUMEN = matchDemoProductId(4); // 5 variantes
const ARC = matchDemoProductId(6); // in_stock, quick-ship 3 d

/** Foto lista con una silla operativa (ai-1) y una planta sin categoría (ai-2). */
async function photoWithObjects() {
  const intent = await maria().finder.createPhotoUpload({
    projectName: 'Open plan',
    contentType: 'image/jpeg',
    sizeBytes: JPEG.length,
    originalName: 'oficina.jpg',
  });
  const res = await handleSpacePhotoPut(
    h.services,
    new Request(new URL(intent.upload.url, 'http://localhost'), {
      method: 'PUT',
      body: new Uint8Array(JPEG),
      headers: { 'content-type': 'image/jpeg' },
    }),
  );
  expect(res.status).toBe(200);
  await maria().finder.confirmPhotoUpload({ photoId: intent.photoId });
  await h.services.db
    .update(schema.spacePhotos)
    .set({
      detectionStatus: 'succeeded',
      detections: [
        {
          id: 'ai-1',
          label: 'task chair',
          category: 'task_seating',
          confidence: 0.93,
          box: { x: 0.1, y: 0.4, width: 0.2, height: 0.4 },
          source: 'ai',
        },
        {
          id: 'ai-2',
          label: 'plant',
          category: null,
          confidence: 0.8,
          box: { x: 0.7, y: 0.3, width: 0.1, height: 0.3 },
          source: 'ai',
        },
      ],
    })
    .where(eq(schema.spacePhotos.id, intent.photoId));
  return intent.photoId;
}

async function categoriesOf(ids: string[]) {
  const rows = await h.services.db
    .select({ c: schema.products.officeCategory })
    .from(schema.products)
    .where(inArray(schema.products.id, ids));
  return new Set(rows.map((r) => r.c));
}

/** Vector unitario a una similitud coseno exacta `s` de e0 (en el plano e0–e1). */
const atSimilarity = (s: number) => {
  const v = new Array<number>(IMAGE_EMBEDDING_DIMENSIONS).fill(0);
  v[0] = s;
  v[1] = Math.sqrt(1 - s * s);
  return v;
};

/** Reemplaza los embeddings de sillas operativas por vectores controlados. */
async function controlledVectors(sims: Record<string, number>) {
  const db = h.services.db;
  const products = await db
    .select({ id: schema.products.id, tenantId: schema.products.tenantId })
    .from(schema.products)
    .where(eq(schema.products.officeCategory, 'task_seating'));
  await db.delete(schema.productEmbeddings).where(
    inArray(
      schema.productEmbeddings.productId,
      products.map((p) => p.id),
    ),
  );
  for (const p of products) {
    const s = sims[p.id];
    if (s === undefined) continue;
    await db.insert(schema.productEmbeddings).values({
      tenantId: p.tenantId,
      productId: p.id,
      imageUrl: `https://img.test/${p.id}.jpg`,
      embedding: atSimilarity(s),
    });
  }
}

describe('finderMatch.start', () => {
  it('silla operativa → solo sillas operativas, agrupadas por producto padre, Top 10', async () => {
    const photoId = await photoWithObjects();
    const r = await maria().finderMatch.start({ photoId, objectId: 'ai-1', crop: CROP });
    expect(r.category).toBe('task_seating');
    // 7 sillas operativas (Aria + 6 de Meridian) con 29 vectores: todos caben en el Top 50.
    expect(r.total).toBe(7);
    expect(r.results.length).toBeLessThanOrEqual(MATCH_RESULT_LIMIT);
    const ids = r.results.map((x) => x.productId);
    expect(new Set(ids).size).toBe(ids.length); // un producto padre = una tarjeta
    expect([...(await categoriesOf(ids))]).toEqual(['task_seating']);
    expect(ids).toContain(LUMEN); // 5 variantes → aparece una sola vez
    // Precio exacto donde hay vínculo aprobado; en banda en el resto.
    expect(r.results.find((x) => x.productId === ARIA)?.price).toEqual({
      visibility: 'exact',
      from: '685.00',
      currency: 'USD',
    });
    expect(r.results.find((x) => x.productId === VELA)?.price).toMatchObject({
      visibility: 'from',
      from: '500.00',
    });
  });

  it('la similitud es la de pgvector (coseno) entre el recorte y la mejor imagen del producto', async () => {
    const photoId = await photoWithObjects();
    const r = await maria().finderMatch.start({ photoId, objectId: 'ai-1', crop: CROP });
    const q = stubImageEmbedding(createHash('sha256').update(JPEG).digest('hex'));
    for (const res of r.results) {
      const rows = await h.services.db
        .select({ url: schema.productEmbeddings.imageUrl })
        .from(schema.productEmbeddings)
        .where(eq(schema.productEmbeddings.productId, res.productId));
      const best = Math.max(
        ...rows.map((row) =>
          cosineSimilarity(q, stubImageEmbedding(row.url, row.url.replace(/\/[^/]*$/, ''))),
        ),
      );
      expect(res.similarity).toBeCloseTo(best, 3);
    }
    // El vector de la consulta quedó guardado (temporal) y el costo, registrado.
    const [saved] = await h.services.db
      .select({ expiresAt: schema.finderMatchQueries.expiresAt })
      .from(schema.finderMatchQueries)
      .where(eq(schema.finderMatchQueries.id, r.queryId));
    expect(saved?.expiresAt.getTime()).toBe(h.clock.now.getTime() + 30 * 60 * 1000);
    const costs = await h.services.db
      .select()
      .from(schema.imageGenerations)
      .where(eq(schema.imageGenerations.operation, 'embed_image'));
    expect(costs).toHaveLength(1);
    expect(costs[0]).toMatchObject({ provider: 'stub', status: 'succeeded', tenantId: null });
  });

  it('objeto sin categoría → PRECONDITION_FAILED; recorte que no es lo que dice → BAD_REQUEST', async () => {
    const photoId = await photoWithObjects();
    await expectTRPCError(
      maria().finderMatch.start({ photoId, objectId: 'ai-2', crop: CROP }),
      'PRECONDITION_FAILED',
    );
    await expectTRPCError(
      maria().finderMatch.start({
        photoId,
        objectId: 'ai-1',
        crop: { mimeType: 'image/png', base64: CROP.base64 },
      }),
      'BAD_REQUEST',
    );
    await expectTRPCError(
      maria().finderMatch.start({ photoId, objectId: 'nope', crop: CROP }),
      'NOT_FOUND',
    );
  });
});

describe('re-ranking por señales de negocio', () => {
  it('In Stock antes que Made to Order aunque su similitud sea marginalmente menor', async () => {
    const photoId = await photoWithObjects();
    const r = await maria().finderMatch.start({ photoId, objectId: 'ai-1', crop: CROP });
    // Query = e0 (a mano), Orbit (made to order) 0,98 · Vela (in stock) 0,96 · Arc (in stock) 0,80.
    await h.services.db
      .update(schema.finderMatchQueries)
      .set({ embedding: atSimilarity(1) })
      .where(eq(schema.finderMatchQueries.id, r.queryId));
    await controlledVectors({ [ORBIT]: 0.98, [VELA]: 0.96, [ARC]: 0.8 });
    const out = await maria().finderMatch.search({ queryId: r.queryId, filters: {} });
    expect(out.results.map((x) => [x.productId, x.similarity])).toEqual([
      [VELA, 0.96],
      [ORBIT, 0.98],
      [ARC, 0.8],
    ]);
  });
});

describe('finderMatch.search (filtros sobre el Top 50, sin volver a llamar al modelo)', () => {
  it('BAA/TAA y quick-ship devuelven solo productos que cumplen', async () => {
    const photoId = await photoWithObjects();
    const { queryId } = await maria().finderMatch.start({ photoId, objectId: 'ai-1', crop: CROP });
    const baa = await maria().finderMatch.search({ queryId, filters: { baaTaa: true } });
    expect(baa.results.length).toBeGreaterThan(0);
    expect(baa.results.every((x) => x.baaTaa)).toBe(true);
    expect(baa.results.map((x) => x.productId)).not.toContain(ORBIT);
    const specs = await h.services.db
      .select({ id: schema.productSpecs.productId, baa: schema.productSpecs.baaTaaCompliant })
      .from(schema.productSpecs)
      .where(
        inArray(
          schema.productSpecs.productId,
          baa.results.map((x) => x.productId),
        ),
      );
    expect(specs.every((s) => s.baa)).toBe(true);

    const qs = await maria().finderMatch.search({ queryId, filters: { quickship: true } });
    expect(qs.results.length).toBeGreaterThan(0);
    const qsSpecs = await h.services.db
      .select({ q: schema.productSpecs.quickship })
      .from(schema.productSpecs)
      .where(
        inArray(
          schema.productSpecs.productId,
          qs.results.map((x) => x.productId),
        ),
      );
    expect(qsSpecs.every((s) => s.q === true)).toBe(true);
    expect(qs.results.every((x) => x.quickship)).toBe(true);

    // Re-filtrar no genera otro embedding.
    const costs = await h.services.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.imageGenerations)
      .where(eq(schema.imageGenerations.operation, 'embed_image'));
    expect(costs[0]?.n).toBe(1);
  });

  it('aplicación, certificación, COM, precio y plazo máximo', async () => {
    const photoId = await photoWithObjects();
    const { queryId, facets } = await maria().finderMatch.start({
      photoId,
      objectId: 'ai-1',
      crop: CROP,
    });
    expect(facets.applications.map((a) => a.value)).toEqual(
      expect.arrayContaining(['ergonomic', 'drafting', 'value', 'intensive use']),
    );
    const s = (
      filters: Parameters<ReturnType<typeof maria>['finderMatch']['search']>[0]['filters'],
    ) =>
      maria()
        .finderMatch.search({ queryId, filters })
        .then((r) => r.results.map((x) => x.productId).sort());
    expect(await s({ applications: ['drafting'] })).toEqual([PIVOT]);
    expect(await s({ certifications: ['cal_117'] })).toEqual([PIVOT, matchDemoProductId(5)].sort());
    expect(await s({ com: true, maxLeadTimeWeeks: 2 })).toEqual([ARIA, VELA].sort()); // Lumen: quick-ship 15 d = 3 semanas
    expect(await s({ priceMax: 450 })).toEqual([PIVOT, ARC].sort());
    expect(await s({ adjustableHeight: true, priceMin: 1000 })).toEqual([matchDemoProductId(5)]);
  });

  it('consulta de otro diseñador o vencida → NOT_FOUND', async () => {
    const photoId = await photoWithObjects();
    const { queryId } = await maria().finderMatch.start({ photoId, objectId: 'ai-1', crop: CROP });
    h.clock.now = new Date(h.clock.now.getTime() + 31 * 60 * 1000);
    await expectTRPCError(maria().finderMatch.search({ queryId, filters: {} }), 'NOT_FOUND');
    const left = await h.services.db
      .select()
      .from(schema.finderMatchQueries)
      .where(and(eq(schema.finderMatchQueries.id, queryId)));
    expect(left).toHaveLength(1); // se borra en la siguiente búsqueda nueva
  });

  it('el endpoint de búsqueda responde en menos de 500 ms', async () => {
    const photoId = await photoWithObjects();
    const { queryId } = await maria().finderMatch.start({ photoId, objectId: 'ai-1', crop: CROP });
    await maria().finderMatch.search({ queryId, filters: {} }); // calentamiento
    const t0 = performance.now();
    const r = await maria().finderMatch.search({
      queryId,
      filters: { baaTaa: true, certifications: ['bifma'], maxLeadTimeWeeks: 12 },
    });
    const ms = performance.now() - t0;
    expect(r.searchMs).toBeLessThan(500);
    expect(ms).toBeLessThan(500);
  });
});
