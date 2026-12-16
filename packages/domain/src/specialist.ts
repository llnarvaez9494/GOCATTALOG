import { z } from 'zod';

/**
 * "Hablar con un especialista" (Prompt 22): consulta del diseñador sobre un producto (desde la
 * ficha) o una cotización completa (desde el carrito). La atiende el fabricante y, si el
 * diseñador tiene un dealer vinculado, también ese dealer.
 */
export const SPECIALIST_MESSAGE_MIN = 10;
export const SPECIALIST_MESSAGE_MAX = 1000;

export const SPECIALIST_INQUIRY_STATUSES = ['open', 'answered', 'closed'] as const;
export type SpecialistInquiryStatus = (typeof SPECIALIST_INQUIRY_STATUSES)[number];

export const specialistContextSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('product'), productId: z.uuid() }),
  z.strictObject({ kind: z.literal('quote'), quoteId: z.uuid() }),
]);
export type SpecialistContext = z.infer<typeof specialistContextSchema>;

export const createSpecialistInquiryInputSchema = z.strictObject({
  context: specialistContextSchema,
  message: z.string().trim().min(SPECIALIST_MESSAGE_MIN).max(SPECIALIST_MESSAGE_MAX),
});
export type CreateSpecialistInquiryInput = z.infer<typeof createSpecialistInquiryInputSchema>;

export const specialistInquiryIdInputSchema = z.strictObject({ inquiryId: z.uuid() });

export const listSpecialistInquiriesInputSchema = z.strictObject({
  status: z.enum(SPECIALIST_INQUIRY_STATUSES).optional(),
  limit: z.int().min(1).max(100).default(50),
});
