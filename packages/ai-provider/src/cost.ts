import { schema, type AppDatabase } from '@gocattalog/db';

import type { AIOperation, AIScope } from './types';

/** Una fila de image_generations: TODA llamada a la IA (stub o real, cacheada o no). */
export interface CostEntry {
  scope: AIScope;
  operation: AIOperation;
  provider: string;
  costUsd: number;
  cached: boolean;
  status: 'succeeded' | 'failed';
  productId?: string | null;
  variantHash?: string | null;
  jobId?: string | null;
  error?: string | null;
}

export interface CostRecorder {
  record(entry: CostEntry): Promise<void>;
}

/** Persistencia real: inserta en image_generations (costo en USD, 4 decimales). */
export function createDbCostRecorder(db: AppDatabase): CostRecorder {
  return {
    async record(entry) {
      await db.insert(schema.imageGenerations).values({
        tenantId: entry.scope.tenantId,
        designerId: entry.scope.designerId,
        operation: entry.operation,
        status: entry.status,
        provider: entry.provider,
        costUsd: (entry.cached ? 0 : entry.costUsd).toFixed(4),
        cached: entry.cached,
        productId: entry.productId ?? null,
        variantHash: entry.variantHash ?? null,
        jobId: entry.jobId ?? null,
        error: entry.error?.slice(0, 1000) ?? null,
      });
    },
  };
}

export function createMemoryCostRecorder(): CostRecorder & { entries: CostEntry[] } {
  const entries: CostEntry[] = [];
  return {
    entries,
    record(entry) {
      entries.push(entry);
      return Promise.resolve();
    },
  };
}
