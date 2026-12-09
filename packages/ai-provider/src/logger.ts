export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** Logging estructurado: un evento con nombre estable + campos. Nunca datos personales ni keys. */
export interface Logger {
  log(level: LogLevel, event: string, fields?: Record<string, unknown>): void;
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Una línea JSON por evento en stdout/stderr (lo que esperan Vercel, Railway, Datadog…). */
export function createJsonLogger(
  options: {
    service?: string;
    level?: LogLevel;
    write?: (line: string, level: LogLevel) => void;
  } = {},
): Logger {
  const min = ORDER[options.level ?? 'info'];
  const write =
    options.write ??
    ((line: string, level: LogLevel) => {
      if (level === 'error' || level === 'warn') process.stderr.write(`${line}\n`);
      else process.stdout.write(`${line}\n`);
    });
  return {
    log(level, event, fields = {}) {
      if (ORDER[level] < min) return;
      write(
        JSON.stringify({
          ts: new Date().toISOString(),
          level,
          service: options.service ?? 'ai-provider',
          event,
          ...fields,
        }),
        level,
      );
    },
  };
}

/** Logger que guarda los eventos en memoria (tests). */
export function createMemoryLogger(): Logger & {
  events: { level: LogLevel; event: string; fields: Record<string, unknown> }[];
} {
  const events: { level: LogLevel; event: string; fields: Record<string, unknown> }[] = [];
  return {
    events,
    log(level, event, fields = {}) {
      events.push({ level, event, fields });
    },
  };
}

export const silentLogger: Logger = { log: () => undefined };
