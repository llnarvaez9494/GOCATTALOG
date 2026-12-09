import type { ImportFailureReason } from '@gocattalog/domain';

/** Problema del ARCHIVO (corrupto, columnas irreconocibles…): la versión pasa a failed sin reintentos. */
export class ImportFailure extends Error {
  readonly reason: ImportFailureReason;
  constructor(reason: ImportFailureReason, detail?: string) {
    super(detail ?? reason);
    this.name = 'ImportFailure';
    this.reason = reason;
  }
}

export const isImportFailure = (e: unknown): e is ImportFailure => e instanceof ImportFailure;
