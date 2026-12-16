import { trpcErrorOf } from './trpc';

/** Evento de ventana: el carrito cambió (el badge del header se refresca). */
export const CART_CHANGED_EVENT = 'gocattalog:cart-changed';

export function notifyCartChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CART_CHANGED_EVENT));
}

/** Código de error del servidor → clave de cart.errors.* */
export function cartErrorKey(error: unknown) {
  const { code, message } = trpcErrorOf(error);
  if (code === 'TOO_MANY_REQUESTS') return 'rateLimited';
  switch (message) {
    case 'QUOTE_TOTAL_CHANGED':
      return 'totalChanged';
    case 'QUOTE_BLOCKED':
      return 'blocked';
    case 'QUOTE_LINK_REQUIRED':
      return 'linkRequired';
    case 'QUOTE_NOT_DRAFT':
      return 'notDraft';
    case 'QUOTE_NOT_DIRECT_PURCHASE':
      return 'notDirect';
    case 'PAYMENT_DECLINED':
      return 'paymentDeclined';
    case 'PAYMENTS_UNAVAILABLE':
      return 'paymentsUnavailable';
    case 'QUOTE_DEALER_NOT_LINKED':
      return 'dealerNotLinked';
    case 'QUOTE_TOTAL_TOO_LARGE':
      return 'tooLarge';
    case 'SERVICE_TIER_UNAVAILABLE':
      return 'serviceUnavailable';
    case 'CART_LINE_NOT_FOUND':
    case 'Cotización no encontrada':
      return 'lineGone';
    case 'COM_FABRIC_NOT_FOUND':
    case 'INVALID_FABRIC_IMAGE':
    case 'COM_NOT_ACCEPTED':
      return 'fabric';
    default:
      return 'generic';
  }
}
export type CartErrorKey = ReturnType<typeof cartErrorKey>;

/**
 * "Descargar PDF (simulado)": un resumen en texto generado en el navegador. NO es el PDF/SIF
 * real (eso llega en el Prompt 22); el nombre del archivo lo deja claro.
 */
export function downloadSimulatedReceipt(quoteId: string, lines: readonly string[]) {
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `cotizacion-${quoteId.slice(0, 8)}-simulada.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Importe en la moneda de la cotización, con el formato del idioma. */
export const formatMoney = (locale: string, amount: string, currency: string) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(Number(amount));
