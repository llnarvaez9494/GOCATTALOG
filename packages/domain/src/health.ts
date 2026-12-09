import { z } from 'zod';

/** Respuesta del procedimiento tRPC `health` (contrato compartido web ↔ mobile). */
export const healthStatusSchema = z.object({
  status: z.literal('ok'),
  service: z.string().min(1),
  timestamp: z.iso.datetime(),
});

export type HealthStatus = z.infer<typeof healthStatusSchema>;
