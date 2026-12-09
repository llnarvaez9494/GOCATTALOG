import { identityStepSchema } from '@gocattalog/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { LOGO_MAX_BYTES, sniffCatalogFile, sniffImageType } from './assets';
import { createHarness, SEED_EMAILS, type Harness } from './testing/harness';
import { handleAssetGet, handleCatalogUpload, handleLogoUpload } from './uploads';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const WEBP = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ');
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

function upload(bytes: Uint8Array, token: string | null, name = 'logo.png') {
  const body = new FormData();
  body.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name);
  return handleLogoUpload(
    h.services,
    new Request('http://localhost/api/uploads/logo', {
      method: 'POST',
      body,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
  );
}

describe('tipo real del archivo', () => {
  it('se decide por los bytes, no por el nombre ni el Content-Type', () => {
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(JPEG)).toBe('image/jpeg');
    expect(sniffImageType(WEBP)).toBe('image/webp');
    expect(sniffImageType(SVG)).toBeNull();
  });
});

describe('subida del logo (paso 1 del onboarding)', () => {
  it('el fabricante sube un PNG y la URL devuelta sirve para branding_json.logoUrl', async () => {
    const res = await upload(PNG, h.tokenFor(SEED_EMAILS.manufacturer));
    expect(res.status).toBe(200);
    const { url } = (await res.json()) as { url: string };
    expect(url).toMatch(/^\/api\/assets\/[0-9a-f-]+\/logo-[0-9a-f-]+\.png$/);
    expect(
      identityStepSchema.safeParse({
        logoUrl: url,
        primaryColor: '#000000',
        secondaryColor: '#ffffff',
        accentColor: '#ff0000',
        fontFamily: null,
      }).success,
    ).toBe(true);
    const served = await handleAssetGet(h.services, url.replace('/api/assets/', ''));
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('rechaza un SVG (u otro tipo) aunque venga como logo.png', async () => {
    const res = await upload(SVG, h.tokenFor(SEED_EMAILS.manufacturer));
    expect(res.status).toBe(415);
  });

  it('rechaza archivos de más de 2 MB', async () => {
    const big = new Uint8Array(LOGO_MAX_BYTES + 1);
    big.set(PNG);
    const res = await upload(big, h.tokenFor(SEED_EMAILS.manufacturer));
    expect(res.status).toBe(413);
  });

  it('sin sesión 401; dealer o diseñador 403', async () => {
    expect((await upload(PNG, null)).status).toBe(401);
    expect((await upload(PNG, h.tokenFor(SEED_EMAILS.dealer))).status).toBe(403);
    expect((await upload(PNG, h.tokenFor(SEED_EMAILS.designer))).status).toBe(403);
  });
});

const enc = (t: string) => new TextEncoder().encode(t);
const PDF = enc('%PDF-1.7\n%binary');
const DWG = enc('AC1032\0\0\0\0');
const RVT = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
const SKP = Uint8Array.from([0xff, 0xfe, 0xff, 0x0e, 0x53, 0x00, 0x6b, 0x00, 0x65, 0x00]);
const IFC = enc('ISO-10303-21;\nHEADER;');
const GLB = enc('glTF\x02\0\0\0');
const ZIP = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0]);
const HTML = enc('<!doctype html><script>alert(1)</script>');

function uploadCatalog(bytes: Uint8Array, purpose: string, token: string | null, name = 'f.bin') {
  const body = new FormData();
  body.append('file', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), name);
  body.append('purpose', purpose);
  return handleCatalogUpload(
    h.services,
    new Request('http://localhost/api/uploads/catalog', {
      method: 'POST',
      body,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
  );
}

describe('subida de archivos del catálogo (Prompt 07)', () => {
  it('reconoce PDF, DWG, Revit, SketchUp, IFC, GLB, ZIP e imágenes por sus bytes', () => {
    expect(sniffCatalogFile(PDF)?.kind).toBe('pdf');
    expect(sniffCatalogFile(DWG)?.kind).toBe('cad');
    expect(sniffCatalogFile(RVT)?.kind).toBe('revit');
    expect(sniffCatalogFile(SKP)?.kind).toBe('sketchup');
    expect(sniffCatalogFile(IFC)?.kind).toBe('ifc');
    expect(sniffCatalogFile(GLB)?.kind).toBe('model3d');
    expect(sniffCatalogFile(ZIP)?.kind).toBe('zip');
    expect(sniffCatalogFile(PNG)?.kind).toBe('image');
    expect(sniffCatalogFile(HTML)).toBeNull();
    expect(sniffCatalogFile(SVG)).toBeNull();
  });

  it('cada tipo de asset acepta solo sus formatos', async () => {
    const token = h.tokenFor(SEED_EMAILS.manufacturer);
    const ok = await uploadCatalog(DWG, 'asset:dwg', token, 'chair.dwg');
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { url: string; fileName: string };
    expect(body.url).toMatch(/^\/api\/assets\/[0-9a-f-]+\/dwg-[0-9a-f-]+\.dwg$/);
    expect(body.fileName).toBe('chair.dwg');
    expect((await uploadCatalog(RVT, 'asset:revit', token)).status).toBe(200);
    expect((await uploadCatalog(PDF, 'asset:price_list', token)).status).toBe(200);
    expect((await uploadCatalog(PDF, 'asset:dwg', token)).status).toBe(415);
    expect((await uploadCatalog(HTML, 'asset:tear_sheet', token)).status).toBe(415);
    expect((await uploadCatalog(PDF, 'asset:video', token)).status).toBe(400);
    expect((await uploadCatalog(PDF, 'asset:nope', token)).status).toBe(400);
    expect((await uploadCatalog(PNG, 'main_image', token)).status).toBe(200);
  });

  it('un PDF se sirve como descarga (no se interpreta en el origen de la app)', async () => {
    const res = await uploadCatalog(PDF, 'certification', h.tokenFor(SEED_EMAILS.manufacturer));
    const { url } = (await res.json()) as { url: string };
    const served = await handleAssetGet(h.services, url.replace('/api/assets/', ''));
    expect(served.headers.get('content-disposition')).toBe('attachment');
    expect(served.headers.get('content-security-policy')).toBe('sandbox');
  });

  it('sin sesión 401; un diseñador 403', async () => {
    expect((await uploadCatalog(PDF, 'asset:epd', null)).status).toBe(401);
    expect((await uploadCatalog(PDF, 'asset:epd', h.tokenFor(SEED_EMAILS.designer))).status).toBe(
      403,
    );
  });
});
