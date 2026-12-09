import { identityStepSchema } from '@gocattalog/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { LOGO_MAX_BYTES, sniffImageType } from './assets';
import { createHarness, SEED_EMAILS, type Harness } from './testing/harness';
import { handleAssetGet, handleLogoUpload } from './uploads';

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
