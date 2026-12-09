import { describe, expect, it } from 'vitest';

import { createAI } from './client';
import { createMemoryCostRecorder } from './cost';
import { createMemoryLogger } from './logger';
import { STUB_COSTS_USD } from './providers/stub';
import { createMemoryStorage } from './storage';
import { recordingWait, SCOPE } from './testing';

/** Sin ninguna variable de entorno: stub, sin API keys, sin Redis. */
function devAI(env: Record<string, string> = {}) {
  const recorder = createMemoryCostRecorder();
  const storage = createMemoryStorage();
  const logger = createMemoryLogger();
  const timing = recordingWait();
  const ai = createAI({ env, recorder, storage, logger, wait: timing.wait });
  return { ai, recorder, storage, logger, timing, provider: ai.forScope(SCOPE) };
}

describe('stub (providers=stub, sin API keys)', () => {
  it('detectObjects devuelve una caja por etiqueta con confianza y categoría', async () => {
    const { ai, provider } = devAI();
    expect(ai.mode).toBe('inline');
    const objects = await provider.detectObjects('https://img.example.com/room.jpg', [
      'office chair',
      'conference table',
      'plant pot',
    ]);
    expect(objects.map((o) => [o.label, o.category])).toEqual([
      ['office chair', 'task_seating'],
      ['conference table', 'meeting_table'],
      ['plant pot', null],
    ]);
    for (const o of objects) {
      const { x, y, width, height } = o.boundingBox;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(1);
      expect(y + height).toBeLessThanOrEqual(1);
      expect(o.confidence).toBeGreaterThan(0.7);
    }
    // Determinista: misma foto + etiquetas → mismas cajas (UI estable en desarrollo).
    expect(
      await provider.detectObjects('https://img.example.com/room.jpg', [
        'office chair',
        'conference table',
        'plant pot',
      ]),
    ).toEqual(objects);
  });

  it('simula 2 s de latencia por defecto (estados de carga de la UI)', async () => {
    const { provider, timing } = devAI();
    await provider.detectObjects('https://img.example.com/room.jpg', ['desk']);
    expect(timing.calls).toEqual([2000]);
  });

  it('la latencia es configurable (AI_STUB_LATENCY_MS)', async () => {
    const { provider, timing } = devAI({ AI_STUB_LATENCY_MS: '0' });
    await provider.detectObjects('https://img.example.com/room.jpg', ['desk']);
    expect(timing.calls).toEqual([]);
  });

  it('segmentar, reemplazar y editar devuelven imágenes reales (PNG) del storage', async () => {
    const { provider, storage } = devAI();
    const room = 'https://img.example.com/room.jpg';
    const mask = await provider.segmentObject(room, { x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
    const render = await provider.replaceObject(room, mask, 'https://img.example.com/chair.png', {
      productId: 'p1',
      variant: { finish: 'oak' },
    });
    const edited = await provider.chatEdit(render, 'make the walls warmer');
    for (const url of [mask, render, edited]) {
      const bytes = await storage.read(url);
      expect(
        Buffer.from(bytes ?? [])
          .subarray(1, 4)
          .toString('ascii'),
      ).toBe('PNG');
    }
  });

  it('cada llamada registra un costo simulado en image_generations', async () => {
    const { provider, recorder } = devAI();
    const room = 'https://img.example.com/room.jpg';
    await provider.detectObjects(room, ['sofa']);
    await provider.segmentObject(room, { x: 0, y: 0, width: 0.5, height: 0.5 });
    await provider.replaceObject(room, 'memory://m.png', 'https://img.example.com/sofa.png', {
      productId: 'p1',
    });
    await provider.chatEdit(room, 'add a rug');
    expect(
      recorder.entries.map((e) => [e.operation, e.provider, e.costUsd, e.cached, e.status]),
    ).toEqual([
      ['detect_objects', 'stub', STUB_COSTS_USD.detect_objects, false, 'succeeded'],
      ['segment_object', 'stub', STUB_COSTS_USD.segment_object, false, 'succeeded'],
      ['replace_object', 'stub', STUB_COSTS_USD.replace_object, false, 'succeeded'],
      ['chat_edit', 'stub', STUB_COSTS_USD.chat_edit, false, 'succeeded'],
    ]);
    expect(recorder.entries.every((e) => e.scope === SCOPE)).toBe(true);
  });
});
