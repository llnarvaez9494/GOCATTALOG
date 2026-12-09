'use client';

import {
  assetTypesOfTab,
  AVAILABILITY_CODES,
  CURRENCY_CODES,
  pendingPaths,
  PRODUCT_TABS,
  type PendableFieldPath,
  type ProductTab,
} from '@gocattalog/domain';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  Input,
  PendingBadge,
  ProductStatusBadge,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from '@gocattalog/ui';
import { Archive, ArchiveRestore, Save } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';

import { api, trpcErrorOf } from '@/lib/trpc';

import {
  emptyEditorState,
  errorAt,
  errorsByTab,
  fromForm,
  toForm,
  validate,
  type EditorState,
  type ErrorMap,
  type HeightMode,
  type SwatchMode,
} from './editor-state';
import {
  CheckboxField,
  FileOrLinkField,
  KeyValueEditor,
  NumberField,
  PendingLabel,
  TextField,
  TriStateField,
} from './form-bits';
import { AssetSlotsSection, CertificationsSection, VariantsSection } from './sections';

export type CatalogOptions = Awaited<ReturnType<typeof api.catalogAdmin.options.query>>;
export type ProductAggregate = Awaited<ReturnType<typeof api.catalogAdmin.get.query>>;

const DIMENSION_KEYS = [
  'widthIn',
  'depthIn',
  'heightIn',
  'lengthIn',
  'seatHeightIn',
  'panelHeightIn',
  'diameterIn',
] as const;

const SERVER_ERRORS = new Set([
  'PRODUCT_NOT_FOUND',
  'CATEGORY_NOT_ALLOWED',
  'SKU_EXISTS',
  'VARIANT_LIMIT',
  'VARIANT_NOT_FOUND',
  'VARIANT_IN_USE',
  'STALE_PRODUCT',
  'PRODUCT_ARCHIVED',
  'FOREIGN_ASSET_URL',
]);

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
}

/**
 * Formulario de producto en 7 pestañas. Un solo "Guardar" valida todo con el esquema Zod
 * compartido (el servidor vuelve a validar) y guarda el producto completo en una transacción.
 */
export function ProductEditor({
  options,
  aggregate,
  onSaved,
}: {
  options: CatalogOptions;
  /** null = producto nuevo. */
  aggregate: ProductAggregate | null;
  onSaved?: () => void;
}) {
  const t = useTranslations();
  const tc = useTranslations('catalog');
  const format = useFormatter();
  const router = useRouter();
  const { toast } = useToast();

  const [state, setState] = useState<EditorState>(() =>
    aggregate
      ? fromForm(aggregate.form)
      : emptyEditorState({
          currency: options.defaults.currency,
          enterpriseThreshold: options.defaults.enterpriseThreshold,
          officeCategory: options.categories[0]?.code,
        }),
  );
  const [errors, setErrors] = useState<ErrorMap>({});
  const [tab, setTab] = useState<ProductTab>('identification');
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const archived = aggregate?.meta.status === 'discontinued';
  const disabled = archived || saving;
  const pending = useMemo(() => pendingPaths(toForm(state)), [state]);
  const isPending = (path: PendableFieldPath) => pending.has(path);
  const tabErrors = useMemo(() => errorsByTab(errors, state), [errors, state]);
  const pendingAssets = state.assets.filter((a) => a.status === 'pending').length;

  const err = (path: string) => {
    const key = errorAt(errors, path);
    return key ? tc(`errors.${key}`) : undefined;
  };

  const set = <K extends Exclude<keyof EditorState, 'assets'>>(
    section: K,
    patch: Partial<EditorState[K]>,
  ) => {
    setState((s) => ({ ...s, [section]: { ...s[section], ...patch } }));
  };

  const categoryLabel = (code: string, fallback: string) =>
    t.has(`officeCategory.${code}`) ? t(`officeCategory.${code}`) : fallback;

  async function save() {
    setServerError(null);
    const { data, errors: found } = validate(state);
    setErrors(found);
    if (!data) {
      const first = PRODUCT_TABS.find((k) => errorsByTab(found, state)[k]);
      if (first) setTab(first);
      toast({ title: tc('errors.form'), variant: 'error' });
      return;
    }
    setSaving(true);
    try {
      if (aggregate) {
        await api.catalogAdmin.update.mutate({
          id: aggregate.meta.id,
          expectedUpdatedAt: aggregate.meta.updatedAt,
          data,
        });
        toast({ title: tc('toast.saved'), variant: 'success' });
        onSaved?.();
      } else {
        const { id } = await api.catalogAdmin.create.mutate(data);
        toast({ title: tc('toast.created'), variant: 'success' });
        router.replace(`/catalog/${id}`);
      }
    } catch (error) {
      const { message } = trpcErrorOf(error);
      const key = SERVER_ERRORS.has(message) ? `errors.server.${message}` : 'errors.server.generic';
      setServerError(message);
      if (message === 'SKU_EXISTS') setErrors({ 'identification.sku': 'sku' });
      if (message === 'CATEGORY_NOT_ALLOWED')
        setErrors({ 'identification.officeCategory': 'invalid' });
      toast({ title: tc(key), variant: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function setArchived(archive: boolean) {
    if (!aggregate) return;
    setSaving(true);
    try {
      if (archive) await api.catalogAdmin.archive.mutate({ id: aggregate.meta.id });
      else await api.catalogAdmin.restore.mutate({ id: aggregate.meta.id });
      toast({ title: tc(archive ? 'toast.archived' : 'toast.restored'), variant: 'success' });
      onSaved?.();
    } catch {
      toast({ title: tc('errors.server.generic'), variant: 'error' });
    } finally {
      setSaving(false);
    }
  }

  const assetsOf = (which: ProductTab) => (
    <AssetSlotsSection
      types={assetTypesOfTab(which)}
      assets={state.assets}
      errors={errors}
      disabled={disabled}
      onChange={(assets) => {
        setState((s) => ({ ...s, assets }));
      }}
    />
  );

  const dateText = (iso: string | null | undefined) =>
    iso ? format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' }) : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-2">
          <Link
            href="/catalog"
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {tc('backToList')}
          </Link>
          <h1 className="text-xl font-semibold">
            {aggregate
              ? tc('editTitle', { sku: aggregate.form.identification.sku })
              : tc('createTitle')}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {aggregate ? <ProductStatusBadge status={aggregate.meta.status} /> : null}
            {aggregate ? (
              <Badge variant={aggregate.meta.specStatus === 'complete' ? 'success' : 'muted'}>
                {tc(`specStatus.${aggregate.meta.specStatus}`)}
              </Badge>
            ) : null}
            <Badge variant={pending.size + pendingAssets === 0 ? 'outline' : 'muted'}>
              {t('pending.summary', { count: pending.size + pendingAssets })}
            </Badge>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {aggregate && !archived ? (
            <Dialog>
              <DialogTrigger asChild>
                <Button type="button" variant="outline" disabled={saving}>
                  <Archive aria-hidden="true" />
                  {tc('actions.archive')}
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{tc('actions.archiveTitle')}</DialogTitle>
                  <DialogDescription>{tc('actions.archiveDescription')}</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button type="button" variant="ghost">
                      {t('common.cancel')}
                    </Button>
                  </DialogClose>
                  <DialogClose asChild>
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => {
                        void setArchived(true);
                      }}
                    >
                      {tc('actions.archive')}
                    </Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : null}
          {archived ? (
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => {
                void setArchived(false);
              }}
            >
              <ArchiveRestore aria-hidden="true" />
              {tc('actions.restore')}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={disabled}
              onClick={() => {
                void save();
              }}
            >
              <Save aria-hidden="true" />
              {saving ? tc('actions.saving') : tc('actions.save')}
            </Button>
          )}
        </div>
      </div>

      {archived ? (
        <p role="status" className="rounded-md border border-border bg-muted p-3 text-sm">
          {tc('archivedNotice')}
        </p>
      ) : null}
      {serverError === 'STALE_PRODUCT' ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-md border p-3 text-sm"
        >
          {tc('errors.server.STALE_PRODUCT')}
          <Button type="button" size="sm" variant="outline" onClick={() => onSaved?.()}>
            {tc('reload')}
          </Button>
        </div>
      ) : null}

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as ProductTab);
        }}
      >
        <TabsList aria-label={tc('title')}>
          {PRODUCT_TABS.map((key) => (
            <TabsTrigger key={key} value={key} data-tab={key}>
              {tc(`tabs.${key}`)}
              {tabErrors[key] ? (
                <Badge variant="danger" className="ms-2">
                  {tc('tabErrors', { count: tabErrors[key] })}
                </Badge>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Identificación */}
        <TabsContent value="identification" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Card>
            <CardContent className="grid gap-4 pt-6">
              <Grid>
                <TextField
                  label={tc('fields.sku')}
                  value={state.identification.sku}
                  error={err('identification.sku')}
                  disabled={disabled}
                  maxLength={64}
                  onChange={(v) => {
                    set('identification', { sku: v ?? '' });
                  }}
                />
                <TextField
                  label={tc('fields.name')}
                  value={state.identification.name}
                  error={err('identification.name')}
                  disabled={disabled}
                  maxLength={160}
                  onChange={(v) => {
                    set('identification', { name: v ?? '' });
                  }}
                />
                <Field
                  label={tc('fields.officeCategory')}
                  hint={tc('fields.officeCategoryHint')}
                  error={err('identification.officeCategory')}
                >
                  {(ids) => (
                    <Select
                      value={state.identification.officeCategory || undefined}
                      disabled={disabled}
                      onValueChange={(officeCategory) => {
                        set('identification', { officeCategory });
                      }}
                    >
                      <SelectTrigger {...ids}>
                        <SelectValue placeholder={t('common.selectPlaceholder')} />
                      </SelectTrigger>
                      <SelectContent>
                        {[
                          ...options.categories,
                          // Un producto conserva su categoría aunque el tenant la haya quitado.
                          ...(state.identification.officeCategory &&
                          !options.categories.some(
                            (c) => c.code === state.identification.officeCategory,
                          )
                            ? [
                                {
                                  code: state.identification.officeCategory,
                                  label: state.identification.officeCategory,
                                },
                              ]
                            : []),
                        ].map((c) => (
                          <SelectItem key={c.code} value={c.code}>
                            {categoryLabel(c.code, c.label)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <Field label={tc('fields.status')}>
                  {(ids) => (
                    <Select
                      value={state.identification.status}
                      disabled={disabled}
                      onValueChange={(status) => {
                        set('identification', { status: status as 'draft' | 'active' });
                      }}
                    >
                      <SelectTrigger {...ids}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="draft">{t('productStatus.draft')}</SelectItem>
                        <SelectItem value="active">{t('productStatus.active')}</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <TextField
                  label={tc('fields.type')}
                  pending={isPending('identification.type')}
                  value={state.identification.type}
                  error={err('identification.type')}
                  disabled={disabled}
                  maxLength={64}
                  onChange={(type) => {
                    set('identification', { type });
                  }}
                />
                <TextField
                  label={tc('fields.style')}
                  pending={isPending('identification.style')}
                  value={state.identification.style}
                  error={err('identification.style')}
                  disabled={disabled}
                  maxLength={64}
                  onChange={(style) => {
                    set('identification', { style });
                  }}
                />
                <TextField
                  label={tc('fields.collection')}
                  pending={isPending('identification.collectionCode')}
                  value={state.identification.collectionCode}
                  error={err('identification.collectionCode')}
                  disabled={disabled}
                  maxLength={64}
                  onChange={(collectionCode) => {
                    set('identification', { collectionCode });
                  }}
                />
              </Grid>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Comercial */}
        <TabsContent value="commercial" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Card>
            <CardContent className="grid gap-4 pt-6">
              <Grid>
                <NumberField
                  label={tc('fields.basePrice')}
                  step={0.01}
                  min={0}
                  value={state.commercial.basePrice}
                  error={err('commercial.basePrice')}
                  disabled={disabled}
                  onChange={(v) => {
                    set('commercial', { basePrice: v ?? Number.NaN });
                  }}
                />
                <Field label={tc('fields.currency')}>
                  {(ids) => (
                    <Select
                      value={state.commercial.currency}
                      disabled={disabled}
                      onValueChange={(currency) => {
                        set('commercial', {
                          currency: currency as EditorState['commercial']['currency'],
                        });
                      }}
                    >
                      <SelectTrigger {...ids}>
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
                <NumberField
                  label={tc('fields.enterpriseThreshold')}
                  min={1}
                  value={state.commercial.enterpriseThreshold}
                  error={err('commercial.enterpriseThreshold')}
                  disabled={disabled}
                  onChange={(v) => {
                    set('commercial', { enterpriseThreshold: v ?? Number.NaN });
                  }}
                />
                <Field label={tc('fields.availability')}>
                  {(ids) => (
                    <Select
                      value={state.commercial.availability}
                      disabled={disabled}
                      onValueChange={(availability) => {
                        set('commercial', {
                          availability: availability as EditorState['commercial']['availability'],
                        });
                      }}
                    >
                      <SelectTrigger {...ids}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {AVAILABILITY_CODES.map((code) => (
                          <SelectItem key={code} value={code}>
                            {t(`availability.${code}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                <NumberField
                  label={tc('fields.leadTimeWeeks')}
                  pending={isPending('commercial.leadTimeWeeks')}
                  min={0}
                  value={state.commercial.leadTimeWeeks}
                  error={err('commercial.leadTimeWeeks')}
                  disabled={disabled}
                  onChange={(leadTimeWeeks) => {
                    set('commercial', { leadTimeWeeks });
                  }}
                />
                <Field label={tc('lastUpdated')}>
                  {(ids) => (
                    <Input
                      {...ids}
                      readOnly
                      value={
                        dateText(
                          aggregate?.meta.availabilityUpdatedAt ?? aggregate?.meta.updatedAt,
                        ) ?? tc('notYetSaved')
                      }
                    />
                  )}
                </Field>
                <TriStateField
                  label={tc('fields.quickship')}
                  value={state.commercial.quickship}
                  disabled={disabled}
                  onChange={(quickship) => {
                    set('commercial', {
                      quickship,
                      quickshipLeadTimeDays:
                        quickship === true ? state.commercial.quickshipLeadTimeDays : null,
                    });
                  }}
                />
                {state.commercial.quickship === true ? (
                  <NumberField
                    label={tc('fields.quickshipDays')}
                    min={1}
                    value={state.commercial.quickshipLeadTimeDays}
                    error={err('commercial.quickshipLeadTimeDays')}
                    disabled={disabled}
                    onChange={(quickshipLeadTimeDays) => {
                      set('commercial', { quickshipLeadTimeDays });
                    }}
                  />
                ) : (
                  <div />
                )}
                <TriStateField
                  label={tc('fields.baaTaa')}
                  value={state.commercial.baaTaaCompliant}
                  disabled={disabled}
                  onChange={(baaTaaCompliant) => {
                    set('commercial', { baaTaaCompliant });
                  }}
                />
                <CheckboxField
                  label={tc('fields.directPurchase')}
                  checked={state.commercial.directPurchaseEnabled}
                  disabled={disabled}
                  onChange={(directPurchaseEnabled) => {
                    set('commercial', { directPurchaseEnabled });
                  }}
                />
              </Grid>
            </CardContent>
          </Card>
          {assetsOf('commercial')}
        </TabsContent>

        {/* Visual */}
        <TabsContent value="visual" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Card>
            <CardContent className="grid gap-4 pt-6">
              <FileOrLinkField
                label={tc('fields.mainImage')}
                pending={isPending('visual.mainImageUrl')}
                value={state.visual.mainImageUrl}
                error={err('visual.mainImageUrl')}
                disabled={disabled}
                purpose="main_image"
                accept="image/png,image/jpeg,image/webp"
                onChange={(mainImageUrl) => {
                  set('visual', { mainImageUrl });
                }}
              />
            </CardContent>
          </Card>
          <VariantsSection
            variants={state.visual.variants}
            variantsInUse={aggregate?.meta.variantsInUse ?? []}
            errors={errors}
            disabled={disabled}
            onChange={(variants) => {
              set('visual', { variants });
            }}
          />
          {assetsOf('visual')}
        </TabsContent>

        {/* Técnico */}
        <TabsContent value="technical" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Card>
            <CardContent className="grid gap-5 pt-6">
              <div className="grid gap-2">
                <PendingLabel
                  label={<span className="text-sm font-medium">{tc('fields.dimensions')}</span>}
                  pending={isPending('technical.dimensions')}
                />
                <p className="text-xs text-muted-foreground">{tc('fields.dimensionsHint')}</p>
                <KeyValueEditor
                  rows={state.technical.dimensions}
                  keyLabel={tc('fields.optionKey')}
                  valueLabel={tc('fields.optionValue')}
                  keyOptions={DIMENSION_KEYS.map((value) => ({
                    value,
                    label: tc(`fields.dimensionKeys.${value}`),
                  }))}
                  maxRows={12}
                  disabled={disabled}
                  onChange={(dimensions) => {
                    set('technical', { dimensions });
                  }}
                />
                {err('technical.dimensions') ? (
                  <p role="alert" className="text-xs font-medium text-danger-foreground">
                    {err('technical.dimensions')}
                  </p>
                ) : null}
              </div>
              <div className="grid gap-2">
                <PendingLabel
                  label={<span className="text-sm font-medium">{tc('fields.materials')}</span>}
                  pending={isPending('technical.materials')}
                />
                <KeyValueEditor
                  rows={state.technical.materials}
                  keyLabel={tc('fields.materialPart')}
                  valueLabel={tc('fields.materialValue')}
                  maxRows={12}
                  disabled={disabled}
                  onChange={(materials) => {
                    set('technical', { materials });
                  }}
                />
                {err('technical.materials') ? (
                  <p role="alert" className="text-xs font-medium text-danger-foreground">
                    {err('technical.materials')}
                  </p>
                ) : null}
              </div>
              <Grid>
                <NumberField
                  label={tc('fields.weightCapacity')}
                  pending={isPending('technical.weightCapacityLbs')}
                  min={1}
                  value={state.technical.weightCapacityLbs}
                  error={err('technical.weightCapacityLbs')}
                  disabled={disabled}
                  onChange={(weightCapacityLbs) => {
                    set('technical', { weightCapacityLbs });
                  }}
                />
                <Field
                  label={
                    <PendingLabel
                      label={tc('fields.heightRange')}
                      pending={isPending('technical.heightRange')}
                    />
                  }
                  error={err('technical.heightRange')}
                >
                  {(ids) => (
                    <Select
                      value={state.technical.height.mode}
                      disabled={disabled}
                      onValueChange={(mode) => {
                        set('technical', {
                          height: { ...state.technical.height, mode: mode as HeightMode },
                        });
                      }}
                    >
                      <SelectTrigger {...ids}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="adjustable">{tc('fields.heightAdjustable')}</SelectItem>
                        <SelectItem value="fixed">{tc('fields.heightFixed')}</SelectItem>
                        <SelectItem value="pending">{t('pending.option')}</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </Field>
                {state.technical.height.mode === 'adjustable' ? (
                  <>
                    <NumberField
                      label={tc('fields.heightMin')}
                      step={0.25}
                      value={state.technical.height.min}
                      disabled={disabled}
                      onChange={(min) => {
                        set('technical', { height: { ...state.technical.height, min } });
                      }}
                    />
                    <NumberField
                      label={tc('fields.heightMax')}
                      step={0.25}
                      value={state.technical.height.max}
                      disabled={disabled}
                      onChange={(max) => {
                        set('technical', { height: { ...state.technical.height, max } });
                      }}
                    />
                  </>
                ) : null}
                <TriStateField
                  label={tc('fields.cableManagement')}
                  value={state.technical.cableManagement}
                  disabled={disabled}
                  onChange={(cableManagement) => {
                    set('technical', { cableManagement });
                  }}
                />
                {state.technical.cableManagement === true ? (
                  <TextField
                    label={tc('fields.cableManagementType')}
                    pending={isPending('technical.cableManagementType')}
                    value={state.technical.cableManagementType}
                    error={err('technical.cableManagementType')}
                    disabled={disabled}
                    maxLength={120}
                    onChange={(cableManagementType) => {
                      set('technical', { cableManagementType });
                    }}
                  />
                ) : null}
              </Grid>
            </CardContent>
          </Card>
          {assetsOf('technical')}
        </TabsContent>

        {/* Cumplimiento */}
        <TabsContent value="compliance" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <CertificationsSection
            certifications={state.compliance.certifications}
            errors={errors}
            disabled={disabled}
            onChange={(certifications) => {
              set('compliance', { certifications });
            }}
          />
          {assetsOf('compliance')}
        </TabsContent>

        {/* Logística / COM */}
        <TabsContent value="logistics" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Card>
            <CardContent className="grid gap-4 pt-6">
              <CheckboxField
                label={tc('fields.acceptsCom')}
                checked={state.logistics.acceptsCom}
                disabled={disabled}
                onChange={(acceptsCom) => {
                  set('logistics', { acceptsCom });
                }}
              />
              {state.logistics.acceptsCom ? (
                <Grid>
                  <NumberField
                    label={tc('fields.comMinYards')}
                    pending={isPending('logistics.comMinYards')}
                    step={0.25}
                    min={0}
                    value={state.logistics.comMinYards}
                    error={err('logistics.comMinYards')}
                    disabled={disabled}
                    onChange={(comMinYards) => {
                      set('logistics', { comMinYards });
                    }}
                  />
                  <NumberField
                    label={tc('fields.comExtraDays')}
                    pending={isPending('logistics.comExtraLeadTimeDays')}
                    min={0}
                    value={state.logistics.comExtraLeadTimeDays}
                    error={err('logistics.comExtraLeadTimeDays')}
                    disabled={disabled}
                    onChange={(comExtraLeadTimeDays) => {
                      set('logistics', { comExtraLeadTimeDays });
                    }}
                  />
                </Grid>
              ) : null}
              <Field
                label={
                  <PendingLabel
                    label={tc('fields.swatches')}
                    pending={isPending('logistics.swatches')}
                  />
                }
              >
                {(ids) => (
                  <Select
                    value={state.logistics.swatchMode}
                    disabled={disabled}
                    onValueChange={(mode) => {
                      const swatchMode = mode as SwatchMode;
                      set('logistics', {
                        swatchMode,
                        swatches:
                          swatchMode === 'list' && state.logistics.swatches.length === 0
                            ? [{ name: '', code: '' }]
                            : state.logistics.swatches,
                      });
                    }}
                  >
                    <SelectTrigger {...ids}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="list">{tc('fields.swatches')}</SelectItem>
                      <SelectItem value="none">{tc('fields.swatchesNone')}</SelectItem>
                      <SelectItem value="pending">{t('pending.option')}</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </Field>
              {state.logistics.swatchMode === 'list' ? (
                <>
                  <KeyValueEditor
                    rows={state.logistics.swatches.map((s) => ({ key: s.name, value: s.code }))}
                    keyLabel={tc('fields.swatchName')}
                    valueLabel={tc('fields.swatchCode')}
                    maxRows={50}
                    disabled={disabled}
                    onChange={(rows) => {
                      set('logistics', {
                        swatches: rows.map((r) => ({ name: r.key, code: r.value })),
                      });
                    }}
                  />
                  {err('logistics.swatches') ? (
                    <p role="alert" className="text-xs font-medium text-danger-foreground">
                      {err('logistics.swatches')}
                    </p>
                  ) : null}
                </>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Especificaciones */}
        <TabsContent value="specifications" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Card>
            <CardContent className="grid gap-4 pt-6">
              <Grid>
                <NumberField
                  label={tc('fields.warranty')}
                  pending={isPending('specifications.warrantyYears')}
                  min={0}
                  value={state.specifications.warrantyYears}
                  error={err('specifications.warrantyYears')}
                  disabled={disabled}
                  onChange={(warrantyYears) => {
                    set('specifications', { warrantyYears });
                  }}
                />
                <TextField
                  label={tc('fields.country')}
                  pending={isPending('specifications.countryOfOrigin')}
                  value={state.specifications.countryOfOrigin}
                  error={err('specifications.countryOfOrigin')}
                  disabled={disabled}
                  maxLength={2}
                  onChange={(v) => {
                    set('specifications', { countryOfOrigin: v ? v.toUpperCase() : null });
                  }}
                />
                <NumberField
                  label={tc('fields.moq')}
                  pending={isPending('specifications.moq')}
                  min={1}
                  value={state.specifications.moq}
                  error={err('specifications.moq')}
                  disabled={disabled}
                  onChange={(moq) => {
                    set('specifications', { moq });
                  }}
                />
                <TriStateField
                  label={tc('fields.installation')}
                  value={state.specifications.installationRequired}
                  disabled={disabled}
                  onChange={(installationRequired) => {
                    set('specifications', { installationRequired });
                  }}
                />
                <TextField
                  label={tc('fields.terms')}
                  pending={isPending('specifications.terms')}
                  multiline
                  maxLength={2000}
                  value={state.specifications.terms}
                  error={err('specifications.terms')}
                  disabled={disabled}
                  onChange={(terms) => {
                    set('specifications', { terms });
                  }}
                />
                <TextField
                  label={tc('fields.packaging')}
                  pending={isPending('specifications.packaging')}
                  multiline
                  maxLength={500}
                  value={state.specifications.packaging}
                  error={err('specifications.packaging')}
                  disabled={disabled}
                  onChange={(packaging) => {
                    set('specifications', { packaging });
                  }}
                />
                <TextField
                  label={tc('fields.care')}
                  pending={isPending('specifications.careNotes')}
                  multiline
                  maxLength={2000}
                  value={state.specifications.careNotes}
                  error={err('specifications.careNotes')}
                  disabled={disabled}
                  onChange={(careNotes) => {
                    set('specifications', { careNotes });
                  }}
                />
                <CheckboxField
                  label={tc('fields.madeToMeasure')}
                  checked={state.specifications.madeToMeasure}
                  disabled={disabled}
                  onChange={(madeToMeasure) => {
                    set('specifications', { madeToMeasure });
                  }}
                />
              </Grid>
            </CardContent>
          </Card>
          {assetsOf('specifications')}
        </TabsContent>
      </Tabs>
      {pending.size > 0 ? (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <PendingBadge short />
          {t('pending.summary', { count: pending.size })}
        </p>
      ) : null}
    </div>
  );
}
