'use client';

import {
  ASSET_TYPES,
  CERTIFICATION_FAMILIES,
  MAX_VARIANT_OPTIONS,
  MAX_VARIANTS,
  VARIANT_OPTION_PRESETS,
  type AssetSlot,
  type AssetTypeCode,
  type CertificationCode,
  type CertificationStatusCode,
  type ProductForm,
  type UploadKind,
} from '@gocattalog/domain';
import {
  AssetStatusBadge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@gocattalog/ui';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import type { EditorVariant, ErrorMap } from './editor-state';
import { errorAt } from './editor-state';
import { CheckboxField, FileOrLinkField, KeyValueEditor, NumberField } from './form-bits';

const ACCEPT: Record<UploadKind, string> = {
  image: 'image/png,image/jpeg,image/webp',
  pdf: '.pdf,application/pdf',
  cad: '.dwg',
  revit: '.rvt,.rfa',
  sketchup: '.skp',
  ifc: '.ifc',
  model3d: '.glb',
  zip: '.zip,application/zip',
};

/* ───────── Assets ───────── */

export function AssetSlotsSection({
  types,
  assets,
  errors,
  disabled,
  onChange,
}: {
  types: readonly AssetTypeCode[];
  assets: AssetSlot[];
  errors: ErrorMap;
  disabled: boolean;
  onChange: (assets: AssetSlot[]) => void;
}) {
  const t = useTranslations();
  if (types.length === 0) return null;
  const groups = [...new Set(types.map((type) => ASSET_TYPES[type].group))];
  const update = (index: number, patch: Partial<AssetSlot>) => {
    onChange(assets.map((a, i) => (i === index ? { ...a, ...patch } : a)));
  };
  return (
    <>
      {groups.map((group) => (
        <Card key={group}>
          <CardHeader>
            <h3 className="text-sm font-semibold">{t(`assetGroup.${group}`)}</h3>
          </CardHeader>
          <CardContent className="grid gap-4">
            {types
              .filter((type) => ASSET_TYPES[type].group === group)
              .map((type) => {
                const index = assets.findIndex((a) => a.type === type);
                const slot = assets[index];
                if (!slot) return null;
                const uploads: readonly UploadKind[] = ASSET_TYPES[type].upload;
                const prefix = `assets.${String(index)}`;
                const urlError = errorAt(errors, `${prefix}.url`);
                const dateError = errorAt(errors, `${prefix}.effectiveDate`);
                return (
                  <div
                    key={type}
                    data-asset-type={type}
                    className="grid gap-3 rounded-md border border-border p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium">{t(`assetType.${type}`)}</span>
                      <AssetStatusBadge status={slot.status} />
                    </div>
                    <FileOrLinkField
                      label={t('catalog.fields.assetUrl')}
                      pending={slot.status === 'pending'}
                      hint={
                        type === 'video'
                          ? t('catalog.fields.linkOnly')
                          : type === 'tear_sheet'
                            ? t('catalog.fields.noPriceHint')
                            : (slot.fileName ?? undefined)
                      }
                      error={urlError ? t(`catalog.errors.${urlError}`) : undefined}
                      disabled={disabled}
                      value={slot.url}
                      purpose={uploads.length > 0 ? `asset:${type}` : undefined}
                      accept={uploads.map((k) => ACCEPT[k]).join(',')}
                      onChange={(url, fileName) => {
                        update(index, {
                          url,
                          fileName: fileName === undefined ? slot.fileName : fileName,
                          status: url ? 'available' : 'pending',
                        });
                      }}
                    />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label={t('catalog.fields.assetStatus')}>
                        {(ids) => (
                          <Select
                            value={slot.status}
                            disabled={disabled}
                            onValueChange={(status) => {
                              update(index, { status: status as AssetSlot['status'] });
                            }}
                          >
                            <SelectTrigger {...ids}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="available">
                                {t('assetStatus.available')}
                              </SelectItem>
                              <SelectItem value="pending">{t('pending.option')}</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      </Field>
                      {type === 'price_list' ? (
                        <Field
                          label={t('catalog.fields.effectiveDate')}
                          error={dateError ? t(`catalog.errors.${dateError}`) : undefined}
                        >
                          {(ids) => (
                            <Input
                              {...ids}
                              type="date"
                              disabled={disabled}
                              value={slot.effectiveDate ?? ''}
                              onChange={(e) => {
                                update(index, { effectiveDate: e.target.value || null });
                              }}
                            />
                          )}
                        </Field>
                      ) : null}
                    </div>
                  </div>
                );
              })}
          </CardContent>
        </Card>
      ))}
    </>
  );
}

/* ───────── Variantes ───────── */

export function VariantsSection({
  variants,
  variantsInUse,
  errors,
  disabled,
  onChange,
}: {
  variants: EditorVariant[];
  variantsInUse: readonly string[];
  errors: ErrorMap;
  disabled: boolean;
  onChange: (variants: EditorVariant[]) => void;
}) {
  const t = useTranslations('catalog');
  const presets = VARIANT_OPTION_PRESETS.map((value) => ({
    value,
    label: t(`fields.optionPresets.${value}`),
  }));
  const update = (index: number, patch: Partial<EditorVariant>) => {
    onChange(variants.map((v, i) => (i === index ? { ...v, ...patch } : v)));
  };
  const listError = errors['visual.variants'];
  return (
    <Card>
      <CardHeader>
        <h3 className="text-sm font-semibold">{t('fields.variants')}</h3>
        <p className="text-xs text-muted-foreground">
          {t('fields.variantsHint', { max: MAX_VARIANTS })}
        </p>
      </CardHeader>
      <CardContent className="grid gap-4">
        {variants.map((variant, index) => {
          const inUse = variant.id !== undefined && variantsInUse.includes(variant.id);
          const prefix = `visual.variants.${String(index)}`;
          const optionsError = errorAt(errors, `${prefix}.options`);
          const imageError = errorAt(errors, `${prefix}.imageUrl`);
          return (
            <fieldset
              key={variant.id ?? `new-${String(index)}`}
              className="grid gap-3 rounded-md border border-border p-3"
            >
              <legend className="px-1 text-sm font-medium">
                {t('fields.variantN', { n: index + 1 })}
              </legend>
              <KeyValueEditor
                rows={variant.options}
                keyLabel={t('fields.optionKey')}
                valueLabel={t('fields.optionValue')}
                keyOptions={presets}
                maxRows={MAX_VARIANT_OPTIONS}
                disabled={disabled}
                onChange={(options) => {
                  update(index, { options });
                }}
              />
              {optionsError ? (
                <p role="alert" className="text-xs font-medium text-danger-foreground">
                  {t(`errors.${optionsError}`)}
                </p>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <NumberField
                  label={t('fields.priceDelta')}
                  step={0.01}
                  disabled={disabled}
                  value={variant.priceDelta}
                  onChange={(priceDelta) => {
                    update(index, { priceDelta });
                  }}
                />
                <CheckboxField
                  label={t('fields.variantAvailable')}
                  checked={variant.available}
                  disabled={disabled}
                  onChange={(available) => {
                    update(index, { available });
                  }}
                />
              </div>
              <FileOrLinkField
                label={t('fields.variantImage')}
                disabled={disabled}
                value={variant.imageUrl}
                purpose="variant_image"
                accept={ACCEPT.image}
                error={imageError ? t(`errors.${imageError}`) : undefined}
                onChange={(imageUrl) => {
                  update(index, { imageUrl });
                }}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled || inUse}
                  onClick={() => {
                    onChange(variants.filter((_, i) => i !== index));
                  }}
                >
                  <Trash2 aria-hidden="true" />
                  {t('actions.remove')}
                </Button>
                {inUse ? (
                  <span className="text-xs text-muted-foreground">{t('fields.variantInUse')}</span>
                ) : null}
              </div>
            </fieldset>
          );
        })}
        {listError ? (
          <p role="alert" className="text-xs font-medium text-danger-foreground">
            {t(`errors.${listError}`)}
          </p>
        ) : null}
        {variants.length < MAX_VARIANTS ? (
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => {
                onChange([
                  ...variants,
                  {
                    options: [{ key: 'fabric', value: '' }],
                    priceDelta: 0,
                    imageUrl: null,
                    available: true,
                  },
                ]);
              }}
            >
              <Plus aria-hidden="true" />
              {t('actions.add')}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/* ───────── Certificaciones ───────── */

type Certification = ProductForm['compliance']['certifications'][number];
const NOT_DECLARED = 'none';

export function CertificationsSection({
  certifications,
  errors,
  disabled,
  onChange,
}: {
  certifications: Certification[];
  errors: ErrorMap;
  disabled: boolean;
  onChange: (certifications: Certification[]) => void;
}) {
  const t = useTranslations();
  const byStandard = new Map(certifications.map((c) => [c.standard, c]));

  const setStandard = (standard: CertificationCode, patch: Partial<Certification> | null) => {
    if (patch === null) {
      onChange(certifications.filter((c) => c.standard !== standard));
      return;
    }
    const current = byStandard.get(standard) ?? {
      standard,
      status: 'pending' as CertificationStatusCode,
      documentUrl: null,
    };
    const next = { ...current, ...patch };
    onChange(
      byStandard.has(standard)
        ? certifications.map((c) => (c.standard === standard ? next : c))
        : [...certifications, next],
    );
  };

  return (
    <Card>
      <CardHeader>
        <h3 className="text-sm font-semibold">{t('catalog.fields.certifications')}</h3>
        <p className="text-xs text-muted-foreground">{t('catalog.fields.certificationsHint')}</p>
      </CardHeader>
      <CardContent className="grid gap-5">
        {(Object.keys(CERTIFICATION_FAMILIES) as (keyof typeof CERTIFICATION_FAMILIES)[]).map(
          (family) => (
            <fieldset key={family} className="grid gap-3">
              <legend className="text-sm font-semibold">
                {t(`catalog.fields.certFamilies.${family}`)}
              </legend>
              {CERTIFICATION_FAMILIES[family].map((standard) => {
                const cert = byStandard.get(standard);
                const index = certifications.findIndex((c) => c.standard === standard);
                const docError =
                  index >= 0
                    ? errorAt(errors, `compliance.certifications.${String(index)}.documentUrl`)
                    : undefined;
                return (
                  <div
                    key={standard}
                    data-certification={standard}
                    className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[14rem_1fr]"
                  >
                    <Field label={t(`certification.${standard}`)}>
                      {(ids) => (
                        <Select
                          value={cert?.status ?? NOT_DECLARED}
                          disabled={disabled}
                          onValueChange={(value) => {
                            setStandard(
                              standard,
                              value === NOT_DECLARED
                                ? null
                                : { status: value as CertificationStatusCode },
                            );
                          }}
                        >
                          <SelectTrigger {...ids}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NOT_DECLARED}>
                              {t('catalog.fields.certNotDeclared')}
                            </SelectItem>
                            <SelectItem value="certified">
                              {t('certificationStatus.certified')}
                            </SelectItem>
                            <SelectItem value="pending">
                              {t('certificationStatus.pending')}
                            </SelectItem>
                            <SelectItem value="not_applicable">
                              {t('certificationStatus.not_applicable')}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    </Field>
                    {cert ? (
                      <FileOrLinkField
                        label={t('catalog.fields.certDocument')}
                        pending={cert.status === 'certified' && cert.documentUrl === null}
                        disabled={disabled}
                        value={cert.documentUrl}
                        purpose="certification"
                        accept={ACCEPT.pdf}
                        error={docError ? t(`catalog.errors.${docError}`) : undefined}
                        onChange={(documentUrl) => {
                          setStandard(standard, { documentUrl });
                        }}
                      />
                    ) : null}
                  </div>
                );
              })}
            </fieldset>
          ),
        )}
      </CardContent>
    </Card>
  );
}
