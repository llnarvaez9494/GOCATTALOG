import type { SimulatedPaymentToken } from '@gocattalog/domain';

/**
 * Pasarela de pago (Prompt 21): por ahora SOLO simulada. No hay SDK de ningún proveedor, no se
 * aceptan ni guardan datos de tarjeta: el cliente manda un token simulado y aquí se decide.
 *
 * Una pasarela real deberá cobrar FUERA de la transacción de la base, con clave de idempotencia
 * y una tabla `payments` (referencia del proveedor, estados, reembolsos).
 */
export type PaymentResult = { status: 'approved'; reference: string } | { status: 'declined' };

export interface PaymentGateway {
  readonly driver: 'simulated';
  charge(input: {
    amountCents: number;
    currency: string;
    token: SimulatedPaymentToken;
    idempotencyKey: string;
  }): Promise<PaymentResult>;
}

export function createSimulatedPaymentGateway(opts: { now: () => Date }): PaymentGateway {
  return {
    driver: 'simulated',
    charge(input) {
      if (input.token === 'sim_declined') return Promise.resolve({ status: 'declined' });
      const key = input.idempotencyKey
        .replace(/[^a-zA-Z0-9]/g, '')
        .slice(0, 8)
        .toUpperCase();
      return Promise.resolve({
        status: 'approved',
        reference: `SIM-${key}-${String(opts.now().getTime())}`,
      });
    },
  };
}
