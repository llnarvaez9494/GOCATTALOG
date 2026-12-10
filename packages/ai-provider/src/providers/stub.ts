import { createHash } from 'node:crypto';

import { GENERIC_DETECTION_VOCABULARY } from '@gocattalog/domain';

import { sleep } from '../http';
import { boxMaskPng, solidPng } from '../image';
import { categoryForLabel } from '../labels';
import type { ObjectStorage } from '../storage';
import type { DetectionBackend, DetectedObject, EditBackend, Metered } from '../types';

/** Costos simulados (USD) del stub: del orden de los reales, para ver números creíbles en dev. */
export const STUB_COSTS_USD = {
  detect_objects: 0.002,
  segment_object: 0.001,
  replace_object: 0.04,
  chat_edit: 0.04,
} as const;

/** Tamaño de las imágenes que inventa el stub (no descarga nada). */
const STUB_SIZE = { width: 1024, height: 768 };

export interface StubOptions {
  storage: ObjectStorage;
  /** Latencia simulada por llamada (ms). */
  latencyMs: number;
  wait?: (ms: number) => Promise<void>;
}

const digest = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest();

/** Número estable 0–1 a partir de un texto (los mocks son deterministas). */
const unit = (seed: Buffer, i: number) => (seed[i % seed.length] ?? 0) / 255;

/** Con vocabularios largos el stub "ve" entre 5 y 8 objetos, no uno por etiqueta. */
const STUB_MAX_OBJECTS = 8;
/** Convención del stub (no mira píxeles): el nombre del archivo simula el tipo de foto. */
const STUB_EMPTY_PHOTO = /(vacia|vacio|empty|sin-muebles)/i;
const STUB_HOME_PHOTO = /(residencial|residential|casa|home)/i;
const GENERIC = new Set<string>(GENERIC_DETECTION_VOCABULARY);

/**
 * Qué etiquetas "encuentra" el stub en una foto: ninguna si el archivo se llama "vacia…",
 * solo las genéricas si es "residencial…", y un subconjunto estable si el vocabulario es largo.
 */
function stubLabels(imageUrl: string, labels: readonly string[]): string[] {
  if (STUB_EMPTY_PHOTO.test(imageUrl)) return [];
  const visible = STUB_HOME_PHOTO.test(imageUrl) ? labels.filter((l) => GENERIC.has(l)) : labels;
  if (visible.length <= STUB_MAX_OBJECTS) return [...visible];
  const photo = digest(imageUrl);
  const count = 5 + Math.floor(unit(photo, 0) * 3.99);
  return [...visible]
    .map((label) => ({ label, rank: unit(digest(imageUrl, label), 7) }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, count)
    .map((r) => r.label);
}

/**
 * Stub funcional: misma interfaz que los proveedores reales, sin red ni API keys. Simula
 * latencia (estados de carga) y costo, y deja imágenes reales (PNG) en el storage.
 */
export function createStubBackends(options: StubOptions): {
  detection: DetectionBackend;
  edit: EditBackend;
} {
  const wait = options.wait ?? sleep;
  const delay = async () => {
    if (options.latencyMs > 0) await wait(options.latencyMs);
  };
  const render = async (kind: string, seed: Buffer): Promise<string> => {
    const rgb: [number, number, number] = [seed[0] ?? 0, seed[1] ?? 0, seed[2] ?? 0];
    const png = solidPng(64, 48, rgb);
    return options.storage.put(`stub/${kind}/${seed.toString('hex', 0, 12)}.png`, png, 'image/png');
  };

  const detection: DetectionBackend = {
    name: 'stub',
    async detectObjects(imageUrl, labels): Promise<Metered<DetectedObject[]>> {
      await delay();
      const value = stubLabels(imageUrl, labels).map((label, i) => {
        const seed = digest(imageUrl, label, i);
        const width = 0.15 + unit(seed, 0) * 0.3;
        const height = 0.15 + unit(seed, 1) * 0.3;
        return {
          label,
          boundingBox: {
            x: Number((unit(seed, 2) * (1 - width)).toFixed(4)),
            y: Number((unit(seed, 3) * (1 - height)).toFixed(4)),
            width: Number(width.toFixed(4)),
            height: Number(height.toFixed(4)),
          },
          confidence: Number((0.8 + unit(seed, 4) * 0.18).toFixed(3)),
          category: categoryForLabel(label),
        };
      });
      return { value, costUsd: STUB_COSTS_USD.detect_objects };
    },
    async segmentObject(imageUrl, boundingBox) {
      await delay();
      const seed = digest(imageUrl, boundingBox);
      const png = boxMaskPng(STUB_SIZE.width, STUB_SIZE.height, boundingBox);
      const value = await options.storage.put(
        `stub/masks/${seed.toString('hex', 0, 12)}.png`,
        png,
        'image/png',
      );
      return { value, costUsd: STUB_COSTS_USD.segment_object };
    },
  };

  const edit: EditBackend = {
    name: 'stub',
    async replaceObject(imageUrl, maskUrl, productImageUrl, opts) {
      await delay();
      const value = await render('replace', digest(imageUrl, maskUrl, productImageUrl, opts));
      return { value, costUsd: STUB_COSTS_USD.replace_object };
    },
    async chatEdit(imageUrl, instruction, context) {
      await delay();
      const value = await render('chat', digest(imageUrl, instruction, context));
      return { value, costUsd: STUB_COSTS_USD.chat_edit };
    },
  };

  return { detection, edit };
}
