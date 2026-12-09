'use client';

import {
  CURRENCY_CODES,
  fieldErrors,
  firstProductSchema,
  FONT_PRESETS,
  fontPresetOf,
  LOCALES,
  ONBOARDING_STEP_COUNT,
  ONBOARDING_STEP_SCHEMAS,
  ONBOARDING_STEPS,
  stepKeyOf,
  type FontPreset,
  type OnboardingStepNumber,
  type SaveStepInput,
} from '@gocattalog/domain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  ImageUpload,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
} from '@gocattalog/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';

import { useSession } from '@/lib/session';
import { api, trpcErrorOf, uploadLogo } from '@/lib/trpc';

export type OnboardingState = Awaited<ReturnType<typeof api.onboarding.state.query>>;

type Errors = Record<string, string>;

interface Forms {
  identity: {
    logoUrl: string;
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
    font: FontPreset;
  };
  contact: OnboardingState['contact'];
  locale: OnboardingState['locale'];
  categories: string[];
  pricing: { enterpriseThreshold: string; currency: string };
  product: { sku: string; name: string; officeCategory: string; basePrice: string };
}

const formsFrom = (s: OnboardingState): Forms => ({
  identity: {
    logoUrl: s.identity.logoUrl ?? '',
    primaryColor: s.identity.primaryColor,
    secondaryColor: s.identity.secondaryColor,
    accentColor: s.identity.accentColor,
    font: fontPresetOf(s.identity.fontFamily),
  },
  contact: s.contact,
  locale: s.locale,
  categories: s.categories,
  pricing: {
    enterpriseThreshold: String(s.pricing.enterpriseThreshold),
    currency: s.pricing.currency,
  },
  product: { sku: '', name: '', officeCategory: s.categories[0] ?? '', basePrice: '' },
});

const identityData = (f: Forms['identity']) => ({
  logoUrl: f.logoUrl.trim() === '' ? null : f.logoUrl.trim(),
  primaryColor: f.primaryColor,
  secondaryColor: f.secondaryColor,
  accentColor: f.accentColor,
  fontFamily: FONT_PRESETS[f.font],
});

/** Datos crudos del paso N (1–5) tal como los valida el esquema compartido. */
function rawStepData(step: 1 | 2 | 3 | 4 | 5, f: Forms): unknown {
  switch (step) {
    case 1:
      return identityData(f.identity);
    case 2:
      return f.contact;
    case 3:
      return { locale: f.locale };
    case 4:
      return { categories: f.categories };
    case 5:
      return f.pricing;
  }
}

const isHexColor = (value: string) => /^#[0-9a-fA-F]{6}$/.test(value);

/**
 * Wizard de onboarding del fabricante. Cada "Siguiente" guarda el paso en el servidor
 * (guardado parcial): cerrar sesión y volver retoma donde se quedó.
 */
export function OnboardingWizard({ initial }: { initial: OnboardingState }) {
  const t = useTranslations('onboarding');
  const tAll = useTranslations();
  const router = useRouter();
  const { toast } = useToast();
  const session = useSession();

  const [state, setState] = useState(initial);
  const [step, setStep] = useState<OnboardingStepNumber>(initial.resumeAt ?? 1);
  const [forms, setForms] = useState<Forms>(() => formsFrom(initial));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);

  const maxReached = state.completedAt ? ONBOARDING_STEP_COUNT : state.step;
  const stepKey = stepKeyOf(step);
  const { setPreview } = session;

  // Paso 1: lo que se edita se aplica en vivo a TODA la app (TenantThemeProvider del layout).
  useEffect(() => {
    if (step !== 1) {
      setPreview(null);
      return;
    }
    const { primaryColor, secondaryColor, accentColor } = forms.identity;
    if (![primaryColor, secondaryColor, accentColor].every(isHexColor)) return;
    setPreview(identityData(forms.identity));
  }, [step, forms.identity, setPreview]);
  useEffect(
    () => () => {
      setPreview(null);
    },
    [setPreview],
  );

  type ObjectForm = 'identity' | 'contact' | 'pricing' | 'product';
  const update = <K extends ObjectForm>(key: K, value: Partial<Forms[K]>) => {
    setForms((prev) => ({ ...prev, [key]: { ...prev[key], ...value } }));
  };
  const set = <K extends 'locale' | 'categories'>(key: K, value: Forms[K]) => {
    setForms((prev) => ({ ...prev, [key]: value }));
  };

  // Paso 6: la categoría del primer producto debe ser una de las elegidas en el paso 4
  // (que pudo cambiar después de cargar el wizard).
  useEffect(() => {
    if (step !== 6) return;
    setForms((prev) =>
      prev.categories.includes(prev.product.officeCategory)
        ? prev
        : { ...prev, product: { ...prev.product, officeCategory: prev.categories[0] ?? '' } },
    );
  }, [step]);

  const errorText = (field: string): string | undefined => {
    if (!(field in errors)) return undefined;
    const key = `errors.${field}`;
    return t.has(key) ? t(key) : t('errors.save');
  };

  /** Valida en el cliente con el MISMO esquema del servidor; devuelve los datos o null. */
  const validate = (n: 1 | 2 | 3 | 4 | 5) => {
    const parsed = ONBOARDING_STEP_SCHEMAS[n].safeParse(rawStepData(n, forms));
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return null;
    }
    setErrors({});
    return parsed.data;
  };

  const save = async (advance: boolean): Promise<boolean> => {
    if (step === 6) return true;
    const data = validate(step);
    if (!data) return false;
    setBusy(true);
    try {
      const result = await api.onboarding.saveStep.mutate({
        step,
        advance,
        data,
      } as SaveStepInput);
      setState((s) => ({ ...s, step: result.step }));
      if (step === 1 || step === 2) await session.refresh(); // branding / nombre del tenant
      return true;
    } catch (e) {
      const { message } = trpcErrorOf(e);
      toast({
        title: message === 'UNKNOWN_CATEGORY' ? t('errors.categories') : t('errors.save'),
        variant: 'error',
      });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const next = async () => {
    if (await save(true)) setStep((s) => Math.min(s + 1, 6) as OnboardingStepNumber);
  };

  const saveAndExit = async () => {
    if (!(await save(false))) return;
    toast({ title: t('saved'), variant: 'success' });
    await session.signOut();
    router.push('/login');
  };

  const finish = async (skip: boolean) => {
    let input: Parameters<typeof api.onboarding.complete.mutate>[0] = { skip: true };
    if (!skip) {
      const parsed = firstProductSchema.safeParse(forms.product);
      if (!parsed.success) {
        setErrors(fieldErrors(parsed.error));
        return;
      }
      input = { skip: false, product: parsed.data };
    }
    setErrors({});
    setBusy(true);
    try {
      await api.onboarding.complete.mutate(input);
      await session.refresh();
      toast({ title: t('completed'), variant: 'success' });
      router.push('/dashboard');
    } catch (e) {
      const { message } = trpcErrorOf(e);
      toast({
        title:
          message === 'SKU_EXISTS'
            ? t('errors.skuExists')
            : message === 'ONBOARDING_INCOMPLETE'
              ? t('errors.incomplete')
              : message === 'CATEGORY_NOT_SELECTED'
                ? t('errors.officeCategory')
                : t('errors.save'),
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const onLogo = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadLogo(file);
      update('identity', { logoUrl: url });
    } catch {
      toast({ title: t('errors.logoUpload'), variant: 'error' });
    } finally {
      setUploading(false);
    }
  };

  const categoryLabel = (code: string, label: string) =>
    tAll.has(`officeCategory.${code}`) ? tAll(`officeCategory.${code}`) : label;

  const body: Record<OnboardingStepNumber, ReactNode> = {
    1: (
      <div className="grid gap-6 lg:grid-cols-[1fr_16rem]">
        <div className="grid gap-4">
          <Field
            label={t('fields.logoUrl')}
            hint={t('fields.logoUrlHint')}
            error={errorText('logoUrl')}
          >
            {(ids) => (
              <Input
                {...ids}
                type="url"
                inputMode="url"
                placeholder="https://"
                value={forms.identity.logoUrl}
                onChange={(e) => {
                  update('identity', { logoUrl: e.target.value });
                }}
              />
            )}
          </Field>
          <ImageUpload
            label={uploading ? t('fields.logoUploading') : t('fields.logoUpload')}
            maxSizeMb={2}
            disabled={uploading}
            onChange={(file) => void onLogo(file)}
          />
          <div className="grid gap-4 sm:grid-cols-3">
            {(['primaryColor', 'secondaryColor', 'accentColor'] as const).map((key) => (
              <Field key={key} label={t(`fields.${key}`)} error={errorText(key)}>
                {(ids) => (
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-hidden="true"
                      tabIndex={-1}
                      className="h-10 w-12 shrink-0 cursor-pointer rounded-md border border-input bg-background p-1"
                      value={isHexColor(forms.identity[key]) ? forms.identity[key] : '#000000'}
                      onChange={(e) => {
                        update('identity', { [key]: e.target.value });
                      }}
                    />
                    <Input
                      {...ids}
                      value={forms.identity[key]}
                      maxLength={7}
                      onChange={(e) => {
                        update('identity', { [key]: e.target.value });
                      }}
                    />
                  </div>
                )}
              </Field>
            ))}
          </div>
          <Field label={t('fields.fontFamily')} error={errorText('fontFamily')}>
            {({ id }) => (
              <Select
                value={forms.identity.font}
                onValueChange={(value) => {
                  update('identity', { font: value as FontPreset });
                }}
              >
                <SelectTrigger id={id}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(FONT_PRESETS) as FontPreset[]).map((preset) => (
                    <SelectItem key={preset} value={preset}>
                      <span style={{ fontFamily: FONT_PRESETS[preset] ?? undefined }}>
                        {t(`fonts.${preset}`)}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        <section
          aria-label={t('preview.title')}
          className="grid content-start gap-3 rounded-lg border bg-muted/40 p-4"
        >
          <p className="text-sm font-medium text-muted-foreground">{t('preview.title')}</p>
          <p className="text-sm">{t('preview.text')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" type="button" tabIndex={-1}>
              {t('preview.button')}
            </Button>
            <Button size="sm" type="button" variant="secondary" tabIndex={-1}>
              {t('preview.button')}
            </Button>
            <Badge className="bg-accent text-accent-foreground">{t('preview.badge')}</Badge>
          </div>
        </section>
      </div>
    ),
    2: (
      <div className="grid gap-4 sm:grid-cols-2">
        {(
          [
            ['tradeName', 'text', 'organization'],
            ['legalName', 'text', 'organization'],
            ['quoteEmail', 'email', 'email'],
            ['phone', 'tel', 'tel'],
            ['website', 'url', 'url'],
          ] as const
        ).map(([key, type, autoComplete]) => (
          <Field key={key} label={t(`fields.${key}`)} error={errorText(key)}>
            {(ids) => (
              <Input
                {...ids}
                type={type}
                autoComplete={autoComplete}
                value={forms.contact[key]}
                onChange={(e) => {
                  update('contact', { [key]: e.target.value });
                }}
              />
            )}
          </Field>
        ))}
      </div>
    ),
    3: (
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">{t('fields.locale')}</legend>
        {LOCALES.map((code) => (
          <label
            key={code}
            className={cn(
              'flex cursor-pointer items-center gap-3 rounded-md border p-3 text-sm',
              forms.locale === code && 'border-primary bg-muted',
            )}
          >
            <input
              type="radio"
              name="locale"
              value={code}
              checked={forms.locale === code}
              onChange={() => {
                set('locale', code);
              }}
            />
            {tAll(`locale.${code}`)}
          </label>
        ))}
      </fieldset>
    ),
    4: (
      <fieldset className="grid gap-2" aria-describedby={errors.categories ? 'cat-err' : undefined}>
        <legend className="mb-2 text-sm font-medium">{t('fields.categories')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {state.availableCategories.map(({ code, label }) => {
            const checked = forms.categories.includes(code);
            return (
              <label
                key={code}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-md border p-3 text-sm',
                  checked && 'border-primary bg-muted',
                )}
              >
                <input
                  type="checkbox"
                  value={code}
                  checked={checked}
                  onChange={(e) => {
                    set(
                      'categories',
                      e.target.checked
                        ? [...forms.categories, code]
                        : forms.categories.filter((c) => c !== code),
                    );
                  }}
                />
                {categoryLabel(code, label)}
              </label>
            );
          })}
        </div>
        {errors.categories ? (
          <p id="cat-err" role="alert" className="text-sm text-danger">
            {t('errors.categories')}
          </p>
        ) : null}
      </fieldset>
    ),
    5: (
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('fields.enterpriseThreshold')}
          hint={t('fields.enterpriseThresholdHint')}
          error={errorText('enterpriseThreshold')}
        >
          {(ids) => (
            <Input
              {...ids}
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              value={forms.pricing.enterpriseThreshold}
              onChange={(e) => {
                update('pricing', { enterpriseThreshold: e.target.value });
              }}
            />
          )}
        </Field>
        <Field label={t('fields.currency')} error={errorText('currency')}>
          {({ id }) => (
            <Select
              value={forms.pricing.currency}
              onValueChange={(value) => {
                update('pricing', { currency: value });
              }}
            >
              <SelectTrigger id={id}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CURRENCY_CODES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      </div>
    ),
    6: (
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('fields.sku')} error={errorText('sku')}>
          {(ids) => (
            <Input
              {...ids}
              value={forms.product.sku}
              onChange={(e) => {
                update('product', { sku: e.target.value });
              }}
            />
          )}
        </Field>
        <Field label={t('fields.productName')} error={errorText('name')}>
          {(ids) => (
            <Input
              {...ids}
              value={forms.product.name}
              onChange={(e) => {
                update('product', { name: e.target.value });
              }}
            />
          )}
        </Field>
        <Field label={t('fields.officeCategory')} error={errorText('officeCategory')}>
          {({ id }) => (
            <Select
              value={forms.product.officeCategory}
              onValueChange={(value) => {
                update('product', { officeCategory: value });
              }}
            >
              <SelectTrigger id={id}>
                <SelectValue placeholder={tAll('common.selectPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {state.availableCategories
                  .filter((c) => forms.categories.includes(c.code))
                  .map(({ code, label }) => (
                    <SelectItem key={code} value={code}>
                      {categoryLabel(code, label)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field
          label={t('fields.basePrice', { currency: forms.pricing.currency })}
          error={errorText('basePrice')}
        >
          {(ids) => (
            <Input
              {...ids}
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              value={forms.product.basePrice}
              onChange={(e) => {
                update('product', { basePrice: e.target.value });
              }}
            />
          )}
        </Field>
      </div>
    ),
  };

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">
          {t('stepOf', { current: step, total: ONBOARDING_STEP_COUNT })}
        </p>
      </div>

      <nav aria-label={t('title')}>
        <ol className="flex flex-wrap gap-2">
          {ONBOARDING_STEPS.map((key, index) => {
            const n = (index + 1) as OnboardingStepNumber;
            const reachable = n <= maxReached;
            return (
              <li key={key}>
                <button
                  type="button"
                  disabled={!reachable || busy}
                  aria-current={n === step ? 'step' : undefined}
                  onClick={() => {
                    setErrors({});
                    setStep(n);
                  }}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm',
                    n === step
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'bg-background text-foreground',
                    !reachable && 'cursor-not-allowed opacity-50',
                  )}
                >
                  <span aria-hidden="true">{n}</span>
                  {t(`steps.${key}`)}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="grid gap-1">
            <h2 className="text-base leading-tight font-semibold">{t(`steps.${stepKey}`)}</h2>
            <CardDescription>{t(`descriptions.${stepKey}`)}</CardDescription>
          </div>
          <HelpButton step={step} name={t(`steps.${stepKey}`)} />
        </CardHeader>
        <CardContent>
          <form
            id="onboarding-step"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (step < 6) void next();
              else void finish(false);
            }}
          >
            {body[step]}
          </form>
        </CardContent>
        <CardFooter className="flex flex-wrap justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={step === 1 || busy}
            onClick={() => {
              setErrors({});
              setStep((s) => Math.max(s - 1, 1) as OnboardingStepNumber);
            }}
          >
            {t('actions.back')}
          </Button>
          <div className="flex flex-wrap gap-2">
            {step < 6 ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void saveAndExit()}
                >
                  {t('actions.saveAndExit')}
                </Button>
                <Button type="submit" form="onboarding-step" disabled={busy || uploading}>
                  {busy ? t('actions.saving') : t('actions.next')}
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void finish(true)}
                >
                  {t('actions.skipAndFinish')}
                </Button>
                <Button type="submit" form="onboarding-step" disabled={busy}>
                  {busy ? t('actions.saving') : t('actions.finish')}
                </Button>
              </>
            )}
          </div>
        </CardFooter>
      </Card>
    </div>
  );
}

/** "Necesito ayuda": deja la solicitud en audit_log (onboarding.help_requested). */
function HelpButton({ step, name }: { step: OnboardingStepNumber; name: string }) {
  const t = useTranslations('onboarding');
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setBusy(true);
    try {
      const trimmed = message.trim();
      await api.onboarding.requestHelp.mutate({
        step,
        ...(trimmed ? { message: trimmed.slice(0, 1000) } : {}),
      });
      toast({ title: t('help.sent'), variant: 'success' });
      setMessage('');
      setOpen(false);
    } catch {
      toast({ title: t('help.error'), variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          {t('actions.needHelp')}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('help.title')}</DialogTitle>
          <DialogDescription>{t('help.description', { step, name })}</DialogDescription>
        </DialogHeader>
        <Field label={t('help.message')}>
          {(ids) => (
            <textarea
              {...ids}
              rows={4}
              maxLength={1000}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
              }}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"
            />
          )}
        </Field>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {t('actions.back')}
            </Button>
          </DialogClose>
          <Button type="button" disabled={busy} onClick={() => void send()}>
            {t('help.send')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
