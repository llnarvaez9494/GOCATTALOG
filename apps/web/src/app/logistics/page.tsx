'use client';

import {
  SERVICE_TIERS,
  serviceCostCents,
  updateServicePricingInputSchema,
  type ServiceTier,
} from '@gocattalog/domain';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  ErrorState,
  Input,
  Label,
  Skeleton,
} from '@gocattalog/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useState } from 'react';

import { AppHeader } from '@/components/app-header';
import { ManufacturerGate } from '@/components/manufacturer-gate';
import { formatMoney } from '@/lib/cart';
import { api } from '@/lib/trpc';

interface TierForm {
  tier: ServiceTier;
  configured: boolean;
  active: boolean;
  base: string;
  perItem: string;
  leadDays: string;
}

const toDollars = (cents: number) => (cents / 100).toFixed(2);
/** "150" / "150.5" / "150.50" → centavos; inválido → NaN (lo rechaza Zod). */
const toCents = (value: string) =>
  /^\d{1,7}(\.\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value) * 100) : Number.NaN;

/** Panel → Logística (Prompt 22): tarifas de drop-off, full service y white glove. */
function LogisticsBody() {
  const t = useTranslations('logistics');
  const locale = useLocale();
  const formId = useId();
  const [tiers, setTiers] = useState<TierForm[] | null>(null);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'invalid' | 'error'>('idle');
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    api.servicePricing.get
      .query()
      .then((res) => {
        setTiers(
          res.tiers.map((r) => ({
            tier: r.tier,
            configured: r.configured,
            // Sin configurar: se proponen los defaults, activos al guardar.
            active: r.configured ? r.active : true,
            base: toDollars(r.baseFeeCents),
            perItem: toDollars(r.perItemFeeCents),
            leadDays: String(r.leadTimeExtraDays),
          })),
        );
      })
      .catch(() => {
        setFailed(true);
      });
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (failed) return <ErrorState title={t('loadError')} onRetry={load} />;
  if (!tiers) return <Skeleton className="h-64 w-full" />;

  const update = (tier: ServiceTier, patch: Partial<TierForm>) => {
    setState('idle');
    setTiers((prev) => prev?.map((r) => (r.tier === tier ? { ...r, ...patch } : r)) ?? prev);
  };

  const save = () => {
    const parsed = updateServicePricingInputSchema.safeParse({
      tiers: tiers.map((r) => ({
        tier: r.tier,
        baseFeeCents: r.tier === 'dropoff' ? 0 : toCents(r.base),
        perItemFeeCents: r.tier === 'dropoff' ? 0 : toCents(r.perItem),
        leadTimeExtraDays: /^\d{1,3}$/.test(r.leadDays.trim()) ? Number(r.leadDays) : Number.NaN,
        active: r.tier === 'dropoff' ? true : r.active,
      })),
    });
    if (!parsed.success) {
      setState('invalid');
      return;
    }
    setState('saving');
    api.servicePricing.update
      .mutate(parsed.data)
      .then(() => {
        setState('saved');
        load();
      })
      .catch(() => {
        setState('error');
      });
  };

  return (
    <Card>
      <CardHeader>
        <h1 className="text-base leading-tight font-semibold">{t('title')}</h1>
        <CardDescription>{t('subtitle')}</CardDescription>
        <p className="text-sm text-muted-foreground" data-testid="logistics-defaults-note">
          {t('defaultsNote')}
        </p>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          noValidate
        >
          {SERVICE_TIERS.map((tier) => {
            const row = tiers.find((r) => r.tier === tier);
            if (!row) return null;
            const id = `${formId}-${tier}`;
            const base = toCents(row.base);
            const perItem = toCents(row.perItem);
            const example =
              Number.isFinite(base) && Number.isFinite(perItem)
                ? serviceCostCents(tier, 10, {
                    dropoff: { baseFeeCents: 0, perItemFeeCents: 0, leadTimeExtraDays: 0 },
                    full_service: null,
                    white_glove: null,
                    [tier]: { baseFeeCents: base, perItemFeeCents: perItem, leadTimeExtraDays: 0 },
                  })
                : null;
            return (
              <fieldset
                key={tier}
                className="grid gap-3 rounded-md border p-4"
                data-testid={`logistics-tier-${tier}`}
              >
                <legend className="px-1 font-medium">{t(`tier.${tier}`)}</legend>
                {tier === 'dropoff' ? (
                  <p className="text-sm text-muted-foreground">{t('dropoffFree')}</p>
                ) : (
                  <>
                    {!row.configured ? (
                      <p className="text-sm text-muted-foreground">{t('unconfigured')}</p>
                    ) : null}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="grid gap-1">
                        <Label htmlFor={`${id}-base`}>{t('base')}</Label>
                        <Input
                          id={`${id}-base`}
                          inputMode="decimal"
                          value={row.base}
                          onChange={(e) => {
                            update(tier, { base: e.target.value });
                          }}
                          data-testid={`logistics-${tier}-base`}
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label htmlFor={`${id}-per`}>{t('perItem')}</Label>
                        <Input
                          id={`${id}-per`}
                          inputMode="decimal"
                          value={row.perItem}
                          onChange={(e) => {
                            update(tier, { perItem: e.target.value });
                          }}
                          data-testid={`logistics-${tier}-per-item`}
                        />
                      </div>
                    </div>
                  </>
                )}
                <div className="grid gap-1 sm:max-w-xs">
                  <Label htmlFor={`${id}-lead`}>{t('leadDays')}</Label>
                  <Input
                    id={`${id}-lead`}
                    inputMode="numeric"
                    value={row.leadDays}
                    onChange={(e) => {
                      update(tier, { leadDays: e.target.value });
                    }}
                    data-testid={`logistics-${tier}-lead`}
                  />
                </div>
                {tier !== 'dropoff' ? (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={row.active}
                      onChange={(e) => {
                        update(tier, { active: e.target.checked });
                      }}
                      data-testid={`logistics-${tier}-active`}
                    />
                    {t('active')}
                  </label>
                ) : null}
                {tier !== 'dropoff' && example !== null ? (
                  <p className="text-xs text-muted-foreground">
                    {t('example', { cost: formatMoney(locale, (example / 100).toFixed(2), 'USD') })}
                  </p>
                ) : null}
              </fieldset>
            );
          })}
          {state === 'invalid' || state === 'error' || state === 'saved' ? (
            <p
              role={state === 'saved' ? 'status' : 'alert'}
              className={`text-sm ${state === 'saved' ? 'text-success-foreground' : 'text-danger-foreground'}`}
              data-testid="logistics-status"
            >
              {t(state)}
            </p>
          ) : null}
          <div>
            <Button type="submit" disabled={state === 'saving'} data-testid="logistics-save">
              {state === 'saving' ? t('saving') : t('save')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export default function LogisticsPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <ManufacturerGate>
          <LogisticsBody />
        </ManufacturerGate>
      </main>
    </>
  );
}
