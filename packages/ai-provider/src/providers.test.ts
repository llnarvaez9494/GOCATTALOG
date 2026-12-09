import { inflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { AIError } from './errors';
import { boxMaskPng, readImageSize, solidPng } from './image';
import { createFluxEdit } from './providers/flux';
import { createGroundingDinoDetection } from './providers/grounding-dino';
import { createUltralyticsDetection } from './providers/ultralytics';
import { createMemoryStorage } from './storage';
import { json, mockFetch } from './testing';

const ROOM = 'https://img.example.com/room.png';
const roomPng = solidPng(200, 100, [200, 200, 200]);
const serveRoom = { match: (u: string) => u === ROOM, respond: () => new Response(roomPng) };

describe('Ultralytics VLM (detección zero-shot)', () => {
  it('envía multipart model/file/classes/normalize con Bearer y normaliza la respuesta', async () => {
    const api = mockFetch([
      serveRoom,
      {
        match: (u) => u === 'https://api.ultralytics.com/v1/predict',
        respond: () =>
          json({
            images: [
              {
                shape: [100, 200],
                results: [
                  { class: 0, name: 'office chair', box: { x1: 0.1, y1: 0.2, x2: 0.4, y2: 0.9 } },
                ],
              },
            ],
          }),
      },
    ]);
    const detect = createUltralyticsDetection({
      apiKey: 'ul_test',
      apiUrl: 'https://api.ultralytics.com/v1',
      model: 'vlm-4b',
      costUsd: 0,
      storage: createMemoryStorage(),
      fetch: api.fetch,
    });
    const { value } = await detect.detectObjects(ROOM, ['office chair', 'sofa']);

    const call = api.calls[1];
    expect(call?.init?.method).toBe('POST');
    expect(new Headers(call?.init?.headers).get('authorization')).toBe('Bearer ul_test');
    const form = call?.init?.body as FormData;
    expect(form.get('model')).toBe('vlm-4b');
    expect(form.getAll('classes')).toEqual(['office chair', 'sofa']);
    expect(form.get('normalize')).toBe('true');
    expect(form.get('file')).toBeInstanceOf(Blob);

    expect(value).toHaveLength(1);
    expect(value[0]?.label).toBe('office chair');
    expect(value[0]?.category).toBe('task_seating');
    expect(value[0]?.confidence).toBeNull(); // la VLM no entrega puntaje
    expect(value[0]?.boundingBox.x).toBeCloseTo(0.1);
    expect(value[0]?.boundingBox.width).toBeCloseTo(0.3);
    expect(value[0]?.boundingBox.height).toBeCloseTo(0.7);
  });

  it('429 es reintentable; 401 no (va directo a la dead-letter)', async () => {
    for (const [status, retryable] of [
      [429, true],
      [401, false],
    ] as const) {
      const api = mockFetch([
        serveRoom,
        { match: (u) => u.endsWith('/predict'), respond: () => json({}, status) },
      ]);
      const detect = createUltralyticsDetection({
        apiKey: 'k',
        apiUrl: 'https://api.ultralytics.com/v1',
        model: 'vlm-4b',
        costUsd: 0,
        storage: createMemoryStorage(),
        fetch: api.fetch,
      });
      const error = await detect.detectObjects(ROOM, ['desk']).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AIError);
      expect((error as AIError).retryable).toBe(retryable);
    }
  });
});

describe('Grounding DINO (Roboflow Inference)', () => {
  it('convierte cajas por centro en píxeles a cajas normalizadas', async () => {
    const api = mockFetch([
      serveRoom,
      {
        match: (u) => u === 'https://dino.example.com/grounding_dino/infer',
        respond: () =>
          json({
            image: { width: 200, height: 100 },
            predictions: [
              { x: 100, y: 50, width: 40, height: 20, confidence: 0.61, class: 'sofa' },
            ],
          }),
      },
    ]);
    const detect = createGroundingDinoDetection({
      url: 'https://dino.example.com/',
      apiKey: 'rf',
      boxThreshold: 0.35,
      textThreshold: 0.25,
      costUsd: 0.001,
      storage: createMemoryStorage(),
      fetch: api.fetch,
    });
    const { value, costUsd } = await detect.detectObjects(ROOM, ['sofa']);
    const sent = JSON.parse(api.calls[1]?.init?.body as string) as Record<string, unknown>;
    expect(sent.text).toEqual(['sofa']);
    expect(sent.image).toMatchObject({ type: 'base64' });
    expect(value).toEqual([
      {
        label: 'sofa',
        boundingBox: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
        confidence: 0.61,
        category: 'lounge',
      },
    ]);
    expect(costUsd).toBe(0.001);
  });
});

describe('segmentación por caja (backends reales)', () => {
  it('genera una máscara del tamaño exacto de la imagen: blanco dentro, negro fuera', async () => {
    const storage = createMemoryStorage();
    const api = mockFetch([serveRoom]);
    const detect = createUltralyticsDetection({
      apiKey: 'k',
      apiUrl: 'https://api.ultralytics.com/v1',
      model: 'vlm-4b',
      costUsd: 0,
      storage,
      fetch: api.fetch,
    });
    const { value, costUsd } = await detect.segmentObject(ROOM, {
      x: 0.5,
      y: 0,
      width: 0.5,
      height: 0.5,
    });
    expect(costUsd).toBe(0);
    const png = Buffer.from((await storage.read(value)) ?? []);
    expect(readImageSize(png)).toEqual({ width: 200, height: 100 });
    // Decodifica IDAT (filtro none, 1 canal) y mira dos píxeles.
    const idatLen = png.readUInt32BE(33);
    const raw = inflateSync(png.subarray(41, 41 + idatLen));
    const px = (x: number, y: number) => raw[y * 201 + 1 + x];
    expect(px(150, 10)).toBe(255); // dentro de la caja → editable
    expect(px(10, 10)).toBe(0); // fuera → se conserva
    expect(px(150, 80)).toBe(0);
  });

  it('boxMaskPng recorta cajas fuera de rango', () => {
    expect(readImageSize(boxMaskPng(10, 10, { x: -1, y: 0.5, width: 5, height: 5 }))).toEqual({
      width: 10,
      height: 10,
    });
  });
});

describe('FLUX 3.1 (edición por máscara, BFL)', () => {
  const setup = (statuses: string[], cost = 4) => {
    const storage = createMemoryStorage();
    let polls = 0;
    const api = mockFetch([
      serveRoom,
      {
        match: (u) => u === 'https://img.example.com/chair.png',
        respond: () => new Response(roomPng),
      },
      {
        match: (u) => u === 'https://api.bfl.ai/v1/flux-3.1-image',
        respond: () =>
          json({ id: 'task-1', polling_url: 'https://api.bfl.ai/v1/get_result?id=task-1', cost }),
      },
      {
        match: (u) => u.startsWith('https://api.bfl.ai/v1/get_result'),
        respond: () => {
          const status = statuses[Math.min(polls++, statuses.length - 1)] ?? 'Ready';
          return json({
            status,
            result: status === 'Ready' ? { sample: 'https://delivery.example.com/out.png' } : null,
          });
        },
      },
      {
        match: (u) => u === 'https://delivery.example.com/out.png',
        respond: () => new Response(roomPng),
      },
    ]);
    const waits: number[] = [];
    let clock = 0;
    const edit = createFluxEdit({
      apiKey: 'bfl_test',
      apiUrl: 'https://api.bfl.ai',
      model: 'flux-3.1-image',
      usdPerCredit: 0.01,
      pollIntervalMs: 500,
      timeoutMs: 2000,
      storage,
      fetch: api.fetch,
      wait: (ms) => {
        waits.push(ms);
        clock += ms;
        return Promise.resolve();
      },
      now: () => clock,
    });
    return { api, edit, storage, waits };
  };

  it('envía imagen + producto + máscara, consulta hasta Ready y copia el resultado al storage', async () => {
    const { api, edit, storage, waits } = setup(['Pending', 'Generating', 'Ready']);
    const maskUrl = await storage.put(
      'm.png',
      boxMaskPng(200, 100, { x: 0, y: 0, width: 1, height: 1 }),
      'image/png',
    );
    const { value, costUsd } = await edit.replaceObject(
      ROOM,
      maskUrl,
      'https://img.example.com/chair.png',
      {
        productId: 'p1',
      },
    );

    const submit = api.calls.find((c) => c.url.endsWith('/flux-3.1-image'));
    expect(new Headers(submit?.init?.headers).get('x-key')).toBe('bfl_test');
    const body = JSON.parse(submit?.init?.body as string) as Record<string, unknown>;
    expect(body.images).toHaveLength(2);
    expect(typeof body.mask).toBe('string'); // base64: solo cambian los píxeles blancos
    expect(body.resolution).toBe('match_first_image');
    expect(body.output_format).toBe('png');
    expect(body).not.toHaveProperty('seed'); // FLUX 3.1 rechaza campos desconocidos

    expect(waits).toEqual([500, 500]);
    expect(value).toMatch(/^memory:\/\/generations\/replace\/[0-9a-f]{24}\.png$/);
    expect(await storage.read(value)).not.toBeNull();
    expect(costUsd).toBe(0.04); // 4 créditos × 0,01 USD
  });

  it('contenido moderado → error no reintentable; sin resultado a tiempo → timeout', async () => {
    const moderated = setup(['Content Moderated']);
    const e1 = await moderated.edit.chatEdit(ROOM, 'x').catch((e: unknown) => e);
    expect(e1).toMatchObject({ code: 'AI_PROVIDER_REJECTED', retryable: false });

    const slow = setup(['Pending']);
    const e2 = await slow.edit.chatEdit(ROOM, 'x').catch((e: unknown) => e);
    expect(e2).toMatchObject({ code: 'AI_TIMEOUT', retryable: true });
  });
});
