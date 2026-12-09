'use client';

import { triStateOf, type TriState } from '@gocattalog/domain';
import {
  Button,
  Field,
  Input,
  PendingBadge,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
} from '@gocattalog/ui';
import { Plus, Trash2, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';

import { uploadCatalogFile } from '@/lib/trpc';

/** Etiqueta con el estado "Pendiente / solicitar al fabricante" cuando el dato falta. */
export function PendingLabel({ label, pending }: { label: ReactNode; pending: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {label}
      {pending ? <PendingBadge /> : null}
    </span>
  );
}

/** '' → null; el resto, número (NaN si no es válido: lo rechaza la validación). */
export const toNullableNumber = (raw: string): number | null =>
  raw.trim() === '' ? null : Number(raw);

export const numberText = (value: number | null) =>
  value === null || Number.isNaN(value) ? '' : String(value);

interface BaseFieldProps {
  label: ReactNode;
  pending?: boolean;
  hint?: ReactNode;
  error?: string | undefined;
  disabled?: boolean;
  className?: string;
}

export function TextField({
  label,
  pending = false,
  hint,
  error,
  disabled,
  className,
  value,
  onChange,
  multiline = false,
  maxLength,
  placeholder,
}: BaseFieldProps & {
  value: string | null;
  onChange: (value: string | null) => void;
  multiline?: boolean;
  maxLength?: number;
  placeholder?: string;
}) {
  const tp = useTranslations('pending');
  return (
    <Field
      label={<PendingLabel label={label} pending={pending} />}
      hint={hint}
      error={error}
      className={className}
    >
      {(ids) =>
        multiline ? (
          <textarea
            {...ids}
            rows={3}
            disabled={disabled}
            maxLength={maxLength}
            value={value ?? ''}
            placeholder={pending ? tp('label') : placeholder}
            onChange={(e) => {
              onChange(e.target.value === '' ? null : e.target.value);
            }}
            className="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
          />
        ) : (
          <Input
            {...ids}
            disabled={disabled}
            maxLength={maxLength}
            value={value ?? ''}
            placeholder={pending ? tp('label') : placeholder}
            onChange={(e) => {
              onChange(e.target.value === '' ? null : e.target.value);
            }}
          />
        )
      }
    </Field>
  );
}

export function NumberField({
  label,
  pending = false,
  hint,
  error,
  disabled,
  className,
  value,
  onChange,
  step = 1,
  min,
}: BaseFieldProps & {
  value: number | null;
  onChange: (value: number | null) => void;
  step?: number;
  min?: number;
}) {
  const tp = useTranslations('pending');
  return (
    <Field
      label={<PendingLabel label={label} pending={pending} />}
      hint={hint}
      error={error}
      className={className}
    >
      {(ids) => (
        <Input
          {...ids}
          type="number"
          inputMode="decimal"
          step={step}
          min={min}
          disabled={disabled}
          value={numberText(value)}
          placeholder={pending ? tp('label') : undefined}
          onChange={(e) => {
            onChange(toNullableNumber(e.target.value));
          }}
        />
      )}
    </Field>
  );
}

/** Sí / No / Pendiente (null). */
export function TriStateField({
  label,
  hint,
  error,
  disabled,
  className,
  value,
  onChange,
}: BaseFieldProps & { value: boolean | null; onChange: (value: boolean | null) => void }) {
  const t = useTranslations('catalog.tri');
  const tp = useTranslations('pending');
  return (
    <Field
      label={<PendingLabel label={label} pending={value === null} />}
      hint={hint}
      error={error}
      className={className}
    >
      {(ids) => (
        <Select
          value={triStateOf(value)}
          disabled={disabled}
          onValueChange={(v) => {
            const next = v as TriState;
            onChange(next === 'pending' ? null : next === 'yes');
          }}
        >
          <SelectTrigger {...ids}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="yes">{t('yes')}</SelectItem>
            <SelectItem value="no">{t('no')}</SelectItem>
            <SelectItem value="pending">{tp('option')}</SelectItem>
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}

export function CheckboxField({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="inline-flex min-h-10 items-center gap-2 text-sm font-medium">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
      />
      {label}
    </label>
  );
}

export interface KeyValueRow {
  key: string;
  value: string;
}

/** Filas clave → valor (dimensiones, materiales, opciones de variante). */
export function KeyValueEditor({
  rows,
  onChange,
  keyLabel,
  valueLabel,
  keyOptions,
  maxRows,
  disabled,
}: {
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
  keyLabel: string;
  valueLabel: string;
  /** Si se da, la clave se elige de esta lista (más las que ya traiga la fila). */
  keyOptions?: readonly { value: string; label: string }[];
  maxRows: number;
  disabled?: boolean;
}) {
  const t = useTranslations('catalog.actions');
  const setRow = (index: number, patch: Partial<KeyValueRow>) => {
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };
  return (
    <div className="grid gap-2">
      {rows.map((row, index) => (
        // El índice es la identidad de la fila mientras se edita (la clave puede cambiar).
        <div key={index} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <Field label={keyLabel}>
            {(ids) =>
              keyOptions ? (
                <Select
                  value={row.key || undefined}
                  disabled={disabled}
                  onValueChange={(key) => {
                    setRow(index, { key });
                  }}
                >
                  <SelectTrigger {...ids}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[
                      ...keyOptions,
                      ...(row.key && !keyOptions.some((o) => o.value === row.key)
                        ? [{ value: row.key, label: row.key }]
                        : []),
                    ].map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  {...ids}
                  disabled={disabled}
                  value={row.key}
                  onChange={(e) => {
                    setRow(index, { key: e.target.value });
                  }}
                />
              )
            }
          </Field>
          <Field label={valueLabel}>
            {(ids) => (
              <Input
                {...ids}
                disabled={disabled}
                value={row.value}
                onChange={(e) => {
                  setRow(index, { value: e.target.value });
                }}
              />
            )}
          </Field>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={disabled}
            aria-label={t('remove')}
            onClick={() => {
              onChange(rows.filter((_, i) => i !== index));
            }}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      ))}
      {rows.length < maxRows ? (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange([...rows, { key: '', value: '' }]);
            }}
          >
            <Plus aria-hidden="true" />
            {t('add')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Enlace https:// o archivo subido. `purpose` dice qué formatos acepta el servidor
 * (`asset:<tipo>`, main_image, variant_image, certification); sin purpose = solo enlace.
 */
export function FileOrLinkField({
  label,
  pending = false,
  hint,
  error,
  disabled,
  value,
  onChange,
  purpose,
  accept,
}: BaseFieldProps & {
  value: string | null;
  onChange: (url: string | null, fileName?: string | null) => void;
  purpose?: string;
  accept?: string;
}) {
  const t = useTranslations('catalog');
  const tp = useTranslations('pending');
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    if (!purpose) return;
    setBusy(true);
    try {
      const { url, fileName } = await uploadCatalogFile(file, purpose);
      onChange(url, fileName);
    } catch {
      toast({ title: t('errors.upload'), variant: 'error' });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <Field label={<PendingLabel label={label} pending={pending} />} hint={hint} error={error}>
      {(ids) => (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            {...ids}
            className="min-w-48 flex-1"
            disabled={disabled}
            inputMode="url"
            value={value ?? ''}
            placeholder={pending ? tp('label') : t('fields.assetUrlPlaceholder')}
            onChange={(e) => {
              onChange(e.target.value.trim() === '' ? null : e.target.value.trim());
            }}
          />
          {value ? (
            <a
              href={value}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-medium text-primary-text underline-offset-4 hover:underline"
            >
              {t('actions.open')}
            </a>
          ) : null}
          {purpose ? (
            <>
              <input
                ref={input}
                type="file"
                className="sr-only"
                tabIndex={-1}
                accept={accept}
                aria-hidden="true"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled || busy}
                onClick={() => input.current?.click()}
              >
                <Upload aria-hidden="true" />
                {busy ? t('actions.uploading') : t('actions.upload')}
              </Button>
            </>
          ) : null}
        </div>
      )}
    </Field>
  );
}
