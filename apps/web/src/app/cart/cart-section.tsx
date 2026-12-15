'use client';

import { Badge, Card } from '@gocattalog/ui';
import { Building2, Store } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { cartErrorKey, formatMoney, notifyCartChanged, type CartErrorKey } from '@/lib/cart';
import { api } from '@/lib/trpc';

import { CartLine } from './cart-line';
import type { CartSectionData } from './cart-view';
import { CheckoutForm, type CheckoutAction } from './checkout-form';
import { PreSubmitChecker } from './pre-submit-checker';

/** Una sección del carrito = la cotización en borrador con un fabricante. */
export function CartSectionCard({
  section,
  contactDefaults,
  onChanged,
}: {
  section: CartSectionData;
  contactDefaults: { name: string; email: string; company: string };
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const router = useRouter();
  const checkerId = useId();
  const installId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<CartErrorKey | null>(null);
  // Dealer elegido en el checkout. Si deja de ser una opción (vínculo revocado tras releer el
  // carrito) se vuelve al dealer por defecto: nunca se envía un dealer que ya no vale.
  const [pickedDealerId, setPickedDealerId] = useState<string | null>(null);
  const { routing } = section;
  const dealerId =
    routing.kind === 'dealer'
      ? (routing.dealerOptions.find((d) => d.id === pickedDealerId)?.id ?? routing.defaultDealerId)
      : null;
  const recipientName =
    routing.kind === 'dealer'
      ? (routing.dealerOptions.find((d) => d.id === dealerId)?.name ?? routing.recipientName)
      : routing.recipientName;
  const money = (amount: string) => formatMoney(locale, amount, section.currency);

  /**
   * Ejecuta un cambio del carrito y vuelve a leerlo: también tras un error, para que la vista
   * (cantidades, checker, dealer, líneas que ya no existen) nunca quede desfasada del servidor.
   */
  const run = (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    // onChanged (relectura) captura sus propios errores: la cadena nunca rechaza.
    void action()
      .catch((e: unknown) => {
        setError(cartErrorKey(e));
      })
      .then(() => onChanged())
      .finally(() => {
        setBusy(false);
      });
  };

  const checkout = (action: CheckoutAction) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const base = {
      quoteId: section.quoteId,
      contact: action.contact,
      expectedTotal: section.total,
      ...(dealerId ? { dealerId } : {}),
    };
    const request =
      action.kind === 'purchase'
        ? api.quotes.purchase.mutate({
            ...base,
            payment: { method: 'simulated', token: 'sim_approved' },
          })
        : api.quotes.submitFormal.mutate(base);
    request
      .then((res) => {
        notifyCartChanged();
        router.push(`/quotes/${res.quoteId}`);
      })
      .catch((e: unknown) => {
        setError(cartErrorKey(e));
        void onChanged().finally(() => {
          setBusy(false);
        });
      });
  };

  const unitsLabel = t('totals.units', { count: section.units });

  return (
    <Card
      className="grid gap-4 p-4 sm:p-6"
      data-testid="cart-section"
      data-quote-id={section.quoteId}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-1">
          <h2 className="text-lg font-semibold">
            {t('section.manufacturer', { name: section.tenant.name })}
          </h2>
          <p
            className="flex items-center gap-1 text-sm text-muted-foreground"
            data-testid="cart-routing"
          >
            {section.routing.kind === 'dealer' ? (
              <Store aria-hidden="true" className="size-4" />
            ) : (
              <Building2 aria-hidden="true" className="size-4" />
            )}
            {routing.kind === 'dealer'
              ? t('section.toDealer', { name: recipientName })
              : t('section.toManufacturer', { name: recipientName })}
          </p>
        </div>
        {section.enterprise ? <Badge variant="info">{t('line.enterprise')}</Badge> : null}
      </header>
      {section.priceVisibility === 'from' ? (
        <p className="text-sm text-muted-foreground">{t('section.priceBand')}</p>
      ) : null}

      <ul className="grid">
        {section.lines.map((line) => (
          <CartLine
            key={line.id}
            line={line}
            currency={section.currency}
            busy={busy}
            onQuantity={(quantity) => {
              run(() => api.cart.updateQuantity.mutate({ lineId: line.id, quantity }));
            }}
            onRemove={() => {
              if (!window.confirm(t('line.removeConfirm', { name: line.productName }))) return;
              run(() => api.cart.removeLine.mutate({ lineId: line.id }));
            }}
            onFabric={(upload) => {
              run(async () => {
                const fabricId = await upload();
                await api.cart.attachComFabric.mutate({ lineId: line.id, fabricId });
              });
            }}
          />
        ))}
      </ul>

      <PreSubmitChecker id={checkerId} section={section} />

      <div className="grid gap-1 text-sm">
        <label htmlFor={installId} className="flex items-center gap-2 font-medium">
          <input
            id={installId}
            type="checkbox"
            className="size-4"
            checked={section.requiresInstallation}
            disabled={busy}
            data-testid="installation-toggle"
            onChange={(e) => {
              const requiresInstallation = e.target.checked;
              run(() =>
                api.cart.setInstallation.mutate({ quoteId: section.quoteId, requiresInstallation }),
              );
            }}
          />
          {t('installation.label')}
        </label>
        <p className="pl-6 text-xs text-muted-foreground">
          {t('installation.hint', {
            flat: money(section.installationPricing.flat),
            perUnit: money(section.installationPricing.perUnit),
          })}
        </p>
      </div>

      <dl className="grid gap-1 border-t pt-3 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">
            {t('totals.subtotal')} · {unitsLabel}
          </dt>
          <dd data-testid="cart-subtotal">{money(section.subtotal)}</dd>
        </div>
        {section.requiresInstallation ? (
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{t('installation.cost')}</dt>
            <dd data-testid="installation-cost">{money(section.installationCost)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-4 text-base font-semibold">
          <dt>{t('totals.total')}</dt>
          <dd data-testid="cart-total" aria-live="polite">
            {money(section.total)}
          </dd>
        </div>
        {section.priceVisibility === 'from' ? (
          <p className="text-xs text-muted-foreground">{t('totals.fromNote')}</p>
        ) : null}
      </dl>

      {error ? (
        <p className="text-sm text-danger-foreground" role="alert" data-testid="cart-error">
          {t(`errors.${error}`)}
        </p>
      ) : null}

      <CheckoutForm
        section={section}
        defaults={contactDefaults}
        checkerId={checkerId}
        busy={busy}
        dealerId={dealerId}
        onDealerChange={setPickedDealerId}
        onCheckout={checkout}
      />
    </Card>
  );
}
