import { createHash } from 'node:crypto';

import { AIError } from '../errors';
import { fetchBytes, requestJson, sleep, type Fetch } from '../http';
import { contentTypeOf } from '../image';
import type { ObjectStorage } from '../storage';
import type { EditBackend, Metered } from '../types';

export interface FluxOptions {
  apiKey: string;
  apiUrl: string;
  /** Ruta del modelo, p. ej. `flux-3.1-image` → POST {apiUrl}/v1/flux-3.1-image */
  model: string;
  usdPerCredit: number;
  pollIntervalMs: number;
  timeoutMs: number;
  storage: ObjectStorage;
  fetch?: Fetch;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
}

interface SubmitResponse {
  id: string;
  polling_url?: string;
  cost?: number;
}

interface PollResponse {
  status: string;
  result?: { sample?: string } | null;
  cost?: number;
}

/** Estados terminales de BFL que no mejoran reintentando. */
const REJECTED = new Set(['Request Moderated', 'Content Moderated', 'Task not found']);
const PENDING = new Set(['Pending', 'Reasoning', 'Generating']);

export const DEFAULT_REPLACE_PROMPT =
  'Replace the object inside the masked area with the product shown in image 2. Match the ' +
  "room's perspective, scale, lighting and shadows from image 1. Do not change anything " +
  'outside the mask.';

/**
 * FLUX (Black Forest Labs) — edición por máscara: solo cambian los píxeles blancos de la
 * máscara, el resto queda fijado a la imagen original (images[0]). API asíncrona: se envía,
 * se consulta `polling_url` hasta `Ready` y se descarga `result.sample` (expira en minutos),
 * que queda copiado en nuestro storage.
 */
export function createFluxEdit(options: FluxOptions): EditBackend {
  const http = options.fetch ?? fetch;
  const wait = options.wait ?? sleep;
  const now = options.now ?? Date.now;
  const name = `flux:${options.model}`;
  const base = options.apiUrl.replace(/\/$/, '');
  const headers = { 'x-key': options.apiKey, 'content-type': 'application/json' };

  /** Las imágenes se envían en base64: así funcionan también URLs privadas o locales. */
  const encode = async (url: string) =>
    Buffer.from(await fetchBytes(http, name, url, (u) => options.storage.read(u))).toString(
      'base64',
    );

  async function generate(body: Record<string, unknown>, kind: string): Promise<Metered<string>> {
    const submit = await requestJson<SubmitResponse>(http, name, `${base}/v1/${options.model}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...body, output_format: 'png' }),
    });
    const pollUrl =
      submit.polling_url ?? `${base}/v1/get_result?id=${encodeURIComponent(submit.id)}`;
    const deadline = now() + options.timeoutMs;
    let credits = submit.cost ?? 0;

    for (;;) {
      const poll = await requestJson<PollResponse>(http, name, pollUrl, {
        headers: { 'x-key': options.apiKey },
      });
      if (typeof poll.cost === 'number') credits = poll.cost;
      if (poll.status === 'Ready') {
        const sample = poll.result?.sample;
        if (!sample) throw new AIError('AI_PROVIDER_ERROR', `${name}: Ready sin result.sample`);
        const bytes = await fetchBytes(http, name, sample);
        const key = createHash('sha256').update(submit.id).digest('hex').slice(0, 24);
        const value = await options.storage.put(
          `generations/${kind}/${key}.png`,
          bytes,
          contentTypeOf(bytes),
        );
        return { value, costUsd: Number((credits * options.usdPerCredit).toFixed(4)) };
      }
      if (REJECTED.has(poll.status)) {
        throw new AIError('AI_PROVIDER_REJECTED', `${name}: ${poll.status}`, {
          retryable: false,
          details: { status: poll.status },
        });
      }
      if (!PENDING.has(poll.status)) {
        throw new AIError('AI_PROVIDER_ERROR', `${name}: estado ${poll.status}`, {
          details: { status: poll.status },
        });
      }
      if (now() >= deadline) {
        throw new AIError(
          'AI_TIMEOUT',
          `${name}: sin resultado tras ${String(options.timeoutMs)} ms`,
          {
            retryable: true,
          },
        );
      }
      await wait(options.pollIntervalMs);
    }
  }

  return {
    name,
    async replaceObject(imageUrl, maskUrl, productImageUrl, opts) {
      const [room, product, mask] = await Promise.all([
        encode(imageUrl),
        encode(productImageUrl),
        encode(maskUrl),
      ]);
      const prompt = opts.prompt
        ? `${DEFAULT_REPLACE_PROMPT} ${opts.prompt}`
        : DEFAULT_REPLACE_PROMPT;
      return generate(
        { prompt, images: [room, product], mask, resolution: 'match_first_image' },
        'replace',
      );
    },
    async chatEdit(imageUrl, instruction, context) {
      const room = await encode(imageUrl);
      const mask = context?.maskUrl ? await encode(context.maskUrl) : undefined;
      const prompt = [...(context?.history ?? []), instruction].join('\n');
      return generate(
        { prompt, images: [room], resolution: 'match_first_image', ...(mask ? { mask } : {}) },
        'chat',
      );
    },
  };
}
