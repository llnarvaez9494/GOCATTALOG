'use client';

import { checkoutContactSchema, type CheckoutContact } from '@gocattalog/domain';
import { Button, Field, Input } from '@gocattalog/ui';
import { CreditCard, FileText, ShoppingCart } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type SyntheticEvent } from 'react';

import { formatMoney } from '@/lib/cart';

import type { CartSectionData } from './cart-view';

export interface CheckoutAction {
  kind: 'quote' | 'purchase';
  contact: CheckoutContact;
}

/**
 * Checkout de una sección: datos del diseñador y los dos caminos.
 * - "Solicitar Cotización" (B2B): siempre visible, deshabilitado si el checker bloquea.
 * - "Comprar ahora" (B2C): SOLO si todos los productos tienen compra directa (y el resto de
 *   reglas); abre un pago simulado sin ningún campo de tarjeta.
 */
export function CheckoutForm({
  section,
  defaults,
  checkerId,
  busy,
  dealerId,
  onDealerChange,
  onCheckout,
}: {
  section: CartSectionData;
  defaults: { name: string; email: string; company: string };
  checkerId: string;
  busy: boolean;
  /** Dealer que recibirá la cotización (lo guarda la sección, que también lo muestra). */
  dealerId: string | null;
  onDealerChange: (dealerId: string) => void;
  onCheckout: (action: CheckoutAction) => void;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const [contact, setContact] = useState({ ...defaults, state: '' });
  const [invalid, setInvalid] = useState(false);
  const [paying, setPaying] = useState(false);
  const { directPurchase, routing } = section;
  // El panel de pago solo está "abierto" mientras la sección sigue siendo elegible: si deja de
  // serlo (enterprise, el fabricante quitó la compra directa…) vuelve el camino A sin recargar.
  const payOpen = paying && directPurchase.eligible;

  const validContact = () => {
    const parsed = checkoutContactSchema.safeParse(contact);
    setInvalid(!parsed.success);
    return parsed.success ? parsed.data : null;
  };
  const submit = (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    // Con el pago simulado abierto no se envía nada por submit (ni Enter ni clic): se paga con
    // su botón o se cancela. Así un camino nunca dispara el otro.
    if (payOpen) return;
    const valid = validContact();
    if (!valid || !section.canSubmit) return;
    onCheckout({ kind: 'quote', contact: valid });
  };

  const field = (key: keyof typeof contact, type = 'text', autoComplete?: string) => (
    <Field label={t(`checkout.${key}`)}>
      {(props) => (
        <Input
          {...props}
          type={type}
          autoComplete={autoComplete}
          value={contact[key]}
          disabled={busy}
          data-testid={`checkout-${key}`}
          onChange={(e) => {
            setContact((c) => ({ ...c, [key]: e.target.value }));
            setInvalid(false);
          }}
        />
      )}
    </Field>
  );

  return (
    <form className="grid gap-4" onSubmit={submit} noValidate>
      <h3 className="font-medium">{t('checkout.title')}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {field('name', 'text', 'name')}
        {field('email', 'email', 'email')}
        {field('company', 'text', 'organization')}
        {field('state', 'text', 'address-level1')}
      </div>
      {routing.dealerOptions.length > 1 ? (
        <Field label={t('checkout.dealer')}>
          {(props) => (
            <select
              {...props}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              value={dealerId ?? ''}
              disabled={busy}
              data-testid="checkout-dealer"
              onChange={(e) => {
                onDealerChange(e.target.value);
              }}
            >
              {routing.dealerOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}
      {invalid ? (
        <p className="text-sm text-danger-foreground" role="alert">
          {t('checkout.invalid')}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          size="lg"
          disabled={!section.canSubmit || busy || payOpen}
          aria-describedby={checkerId}
          data-testid="submit-quote"
        >
          <FileText aria-hidden="true" />
          {busy ? t('checkout.submitting') : t('checkout.submit')}
        </Button>
        {directPurchase.eligible ? (
          <Button
            type="button"
            size="lg"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (validContact()) setPaying(true);
            }}
            data-testid="cart-buy-now"
          >
            <ShoppingCart aria-hidden="true" />
            {t('checkout.buyNow')}
          </Button>
        ) : null}
      </div>
      {!directPurchase.eligible && directPurchase.reasons[0] ? (
        <p className="text-xs text-muted-foreground" data-testid="direct-purchase-unavailable">
          {t(`checkout.unavailable.${directPurchase.reasons[0]}`)}
        </p>
      ) : null}
      {payOpen ? (
        <div
          className="grid gap-3 rounded-md border border-dashed p-4"
          role="group"
          aria-label={t('payment.title')}
          data-testid="simulated-payment"
        >
          <p className="flex items-center gap-2 font-medium">
            <CreditCard aria-hidden="true" className="size-4" />
            {t('payment.title')}
          </p>
          <p className="text-sm text-muted-foreground">{t('payment.note')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                const valid = validContact();
                if (!valid) return;
                onCheckout({ kind: 'purchase', contact: valid });
              }}
              data-testid="simulated-pay"
            >
              {busy
                ? t('payment.paying')
                : t('payment.pay', {
                    amount: formatMoney(locale, section.total, section.currency),
                  })}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setPaying(false);
              }}
            >
              {t('payment.cancel')}
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  );
}
