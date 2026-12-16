'use client';

import { Button, Card, ErrorState, Skeleton } from '@gocattalog/ui';
import { CircleCheck, Download } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { downloadSimulatedReceipt, formatMoney } from '@/lib/cart';
import { api, trpcErrorOf } from '@/lib/trpc';

type Receipt = Awaited<ReturnType<typeof api.quotes.receipt.query>>;

/** "¡Cotización Enviada!" / "¡Pago Exitoso!": resumen de lo enviado, desde snapshots. */
export function QuoteReceipt({ quoteId }: { quoteId: string }) {
  const t = useTranslations('quoteReceipt');
  const locale = useLocale();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState<'draft' | 'loadError' | null>(null);

  useEffect(() => {
    api.quotes.receipt
      .query({ quoteId })
      .then(setReceipt)
      .catch((e: unknown) => {
        setError(trpcErrorOf(e).message === 'QUOTE_NOT_DRAFT' ? 'draft' : 'loadError');
      });
  }, [quoteId]);

  if (error) return <ErrorState title={t(error)} />;
  if (!receipt) return <Skeleton className="h-64" />;

  const money = (amount: string) => formatMoney(locale, amount, receipt.currency);
  const purchase = receipt.orderType === 'direct_purchase';
  const recipient =
    receipt.routedTo === 'dealer'
      ? t('toDealer', { name: receipt.recipientName })
      : t('toManufacturer', { name: receipt.recipientName });
  const reference = receipt.quoteId.slice(0, 8).toUpperCase();

  const download = () => {
    downloadSimulatedReceipt(receipt.quoteId, [
      purchase ? t('titlePurchase') : t('titleQuote'),
      `${t('reference')}: ${reference}`,
      ...(receipt.paymentReference
        ? [`${t('paymentReference')}: ${receipt.paymentReference}`]
        : []),
      `${t('recipient')}: ${recipient}`,
      '',
      ...receipt.lines.map(
        (l) =>
          `${String(l.quantity)} × ${l.productName}${l.variantName ? ` (${l.variantName})` : ''} — ${money(l.lineTotal)}`,
      ),
      '',
      `${t('subtotal')}: ${money(receipt.subtotal)}`,
      ...(receipt.serviceTier !== 'dropoff'
        ? [
            `${t('service', { tier: t(`serviceTier.${receipt.serviceTier}`) })}: ${money(receipt.installationCost)}`,
          ]
        : []),
      `${t('total')}: ${money(receipt.total)}`,
      '',
      t('pdfNote'),
    ]);
  };

  return (
    <Card className="grid gap-5 p-6" data-testid="receipt">
      <div className="grid justify-items-center gap-2 text-center">
        <CircleCheck aria-hidden="true" className="size-10 text-success-foreground" />
        <h1 className="text-2xl font-semibold" data-testid="receipt-title">
          {purchase ? t('titlePurchase') : t('titleQuote')}
        </h1>
        <p className="text-sm text-muted-foreground">
          {purchase
            ? t('subtitlePurchase', { name: receipt.recipientName })
            : t('subtitleQuote', { name: receipt.recipientName })}
        </p>
      </div>
      <dl className="grid gap-1 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t('reference')}</dt>
          <dd className="font-mono">{reference}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('recipient')}</dt>
          <dd data-testid="receipt-recipient">{recipient}</dd>
        </div>
        {receipt.paymentReference ? (
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">{t('paymentReference')}</dt>
            <dd className="font-mono" data-testid="receipt-payment-reference">
              {receipt.paymentReference}
            </dd>
          </div>
        ) : null}
      </dl>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="py-2 font-medium">{t('product')}</th>
            <th className="py-2 text-right font-medium">{t('quantity')}</th>
            <th className="py-2 text-right font-medium">{t('lineTotal')}</th>
          </tr>
        </thead>
        <tbody>
          {receipt.lines.map((l) => (
            <tr key={l.id} className="border-b">
              <td className="py-2">
                <span className="font-medium">{l.productName}</span>
                {l.variantName ? (
                  <span className="block text-xs text-muted-foreground">{l.variantName}</span>
                ) : null}
              </td>
              <td className="py-2 text-right">{l.quantity}</td>
              <td className="py-2 text-right">{money(l.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="grid gap-1 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">{t('subtotal')}</dt>
          <dd>{money(receipt.subtotal)}</dd>
        </div>
        {receipt.serviceTier !== 'dropoff' ? (
          <div className="flex justify-between">
            <dt className="text-muted-foreground">
              {t('service', { tier: t(`serviceTier.${receipt.serviceTier}`) })}
            </dt>
            <dd data-testid="receipt-service">{money(receipt.installationCost)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between text-base font-semibold">
          <dt>{t('total')}</dt>
          <dd data-testid="receipt-total">{money(receipt.total)}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={download} data-testid="receipt-pdf">
          <Download aria-hidden="true" />
          {t('downloadPdf')}
        </Button>
        <Link
          href="/cart"
          className="text-sm font-medium text-primary-text underline-offset-4 hover:underline"
        >
          {t('backToCart')}
        </Link>
      </div>
      <p className="text-xs text-muted-foreground">{t('pdfNote')}</p>
    </Card>
  );
}
