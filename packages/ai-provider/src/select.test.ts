import { describe, expect, it } from 'vitest';

import { readAIEnv } from './env';
import { AIError } from './errors';
import { createMemoryLogger } from './logger';
import { resolveProviders } from './select';
import { createMemoryStorage } from './storage';

const resolve = (env: Record<string, string>) => {
  const logger = createMemoryLogger();
  const providers = resolveProviders(readAIEnv(env), { storage: createMemoryStorage(), logger });
  return { ...providers, logger };
};

describe('selección de proveedor por variables de entorno', () => {
  it('por defecto (sin variables) todo es stub', () => {
    const { detection, edit, selection } = resolve({});
    expect([detection.name, edit.name]).toEqual(['stub', 'stub']);
    expect(selection.detect.fallback).toBe(false);
  });

  it('pasar a proveedores reales es solo cambiar el entorno', () => {
    const ultra = resolve({
      AI_DETECT_PROVIDER: 'ultralytics',
      ULTRALYTICS_API_KEY: 'ul_test',
      AI_EDIT_PROVIDER: 'flux',
      BFL_API_KEY: 'bfl_test',
    });
    expect([ultra.detection.name, ultra.edit.name]).toEqual([
      'ultralytics:vlm-4b',
      'flux:flux-3.1-image',
    ]);

    const dino = resolve({
      AI_DETECT_PROVIDER: 'grounding-dino',
      GROUNDING_DINO_URL: 'https://dino.example.com',
      GROUNDING_DINO_API_KEY: 'rf_test',
    });
    expect(dino.detection.name).toBe('grounding-dino');

    // Modelo y endpoint también salen del entorno.
    const custom = resolve({
      AI_EDIT_PROVIDER: 'flux',
      BFL_API_KEY: 'k',
      BFL_EDIT_MODEL: 'flux-pro-1.0-fill',
      AI_DETECT_PROVIDER: 'ultralytics',
      ULTRALYTICS_API_KEY: 'k',
      ULTRALYTICS_VLM_MODEL: 'vlm-2b',
    });
    expect([custom.detection.name, custom.edit.name]).toEqual([
      'ultralytics:vlm-2b',
      'flux:flux-pro-1.0-fill',
    ]);
  });

  it('sin API key cae al stub automáticamente y lo deja en el log', () => {
    const { detection, edit, selection, logger } = resolve({
      AI_DETECT_PROVIDER: 'ultralytics',
      AI_EDIT_PROVIDER: 'flux',
    });
    expect([detection.name, edit.name]).toEqual(['stub', 'stub']);
    expect(selection.detect).toEqual({ requested: 'ultralytics', active: 'stub', fallback: true });
    expect(selection.edit).toEqual({ requested: 'flux', active: 'stub', fallback: true });
    const warnings = logger.events.filter((e) => e.event === 'ai.provider.fallback_to_stub');
    expect(warnings.map((w) => w.fields.missing)).toEqual(['ULTRALYTICS_API_KEY', 'BFL_API_KEY']);
    // Nunca se loguea el valor de una key.
    expect(JSON.stringify(logger.events)).not.toMatch(/ul_|bfl_/);
  });

  it('Grounding DINO sin URL de servidor también cae al stub', () => {
    const { detection } = resolve({
      AI_DETECT_PROVIDER: 'grounding-dino',
      GROUNDING_DINO_API_KEY: 'rf',
    });
    expect(detection.name).toBe('stub');
  });

  it('un proveedor desconocido es un error de configuración tipado', () => {
    expect(() => readAIEnv({ AI_EDIT_PROVIDER: 'dalle' })).toThrow(AIError);
    try {
      readAIEnv({ AI_EDIT_PROVIDER: 'dalle' });
    } catch (e) {
      expect((e as AIError).code).toBe('AI_CONFIG_ERROR');
    }
  });
});
