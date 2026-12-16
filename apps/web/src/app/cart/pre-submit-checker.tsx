'use client';

import { CircleAlert, CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { CartSectionData } from './cart-view';

/**
 * Pre-submission Checker: lista lo que bloquea el envío (variante faltante, tela COM faltante,
 * vínculo…). Mientras haya algo, "Solicitar Cotización" y "Comprar ahora" quedan deshabilitados.
 * El servidor vuelve a revisarlo todo al enviar.
 */
export function PreSubmitChecker({ id, section }: { id: string; section: CartSectionData }) {
  const t = useTranslations('cart.checker');
  const lineIssues = section.lines.flatMap((l) =>
    l.issues.map((issue) => ({ key: `${l.id}-${issue}`, product: l.productName, issue })),
  );
  const ok = section.canSubmit;
  return (
    <section
      id={id}
      aria-live="polite"
      className={`grid gap-2 rounded-md border p-3 text-sm ${ok ? 'border-success/40' : 'border-danger/40'}`}
      data-testid="pre-submit-checker"
    >
      <h3 className="font-medium">{t('title')}</h3>
      {ok ? (
        <p className="flex items-center gap-2 text-success-foreground" data-testid="checker-ok">
          <CircleCheck aria-hidden="true" className="size-4" />
          {t('ok')}
        </p>
      ) : (
        <>
          <p className="flex items-center gap-2 text-danger-foreground">
            <CircleAlert aria-hidden="true" className="size-4" />
            {t('blocked')}
          </p>
          <ul className="grid list-disc gap-1 pl-6">
            {section.quoteIssues.map((issue) => (
              <li key={issue} data-testid="checker-issue" data-code={issue}>
                {t(`issue.${issue}`)}
              </li>
            ))}
            {lineIssues.map((l) => (
              <li key={l.key} data-testid="checker-issue" data-code={l.issue}>
                {t('lineIssue', { product: l.product, issue: t(`issue.${l.issue}`) })}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
