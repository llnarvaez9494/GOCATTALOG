'use client';

import {
  EVIDENCE_TYPES,
  MAX_EVIDENCE_ITEMS,
  MEMBERSHIP_ORGS,
  PRACTICE_TYPES,
  type EvidenceItem,
  type EvidenceType,
  type LinkProfile,
  type PracticeType,
} from '@gocattalog/domain';
import {
  Button,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@gocattalog/ui';
import { useTranslations } from 'next-intl';
import { useState, type SyntheticEvent } from 'react';

import { uploadEvidence } from '@/lib/trpc';

/** Fila editable: todos los campos como texto; se convierte a EvidenceItem al enviar. */
interface DraftEvidence {
  key: string;
  type: EvidenceType;
  organization: string;
  reference: string;
  url: string;
  fileId: string;
  fileName: string;
}

let seq = 0;
const blank = (type: EvidenceType = 'membership'): DraftEvidence => ({
  key: `ev-${String((seq += 1))}`,
  type,
  organization: 'ASID',
  reference: '',
  url: '',
  fileId: '',
  fileName: '',
});

function toDraft(item: EvidenceItem): DraftEvidence {
  const d = blank(item.type);
  if (item.type === 'membership') {
    return {
      ...d,
      organization: item.organization,
      reference: item.reference,
      fileId: item.fileId ?? '',
    };
  }
  if ('url' in item) return { ...d, url: item.url };
  return { ...d, reference: item.reference ?? '', fileId: item.fileId ?? '' };
}

function toItem(d: DraftEvidence): EvidenceItem | null {
  const fileId = d.fileId || undefined;
  const reference = d.reference.trim() || undefined;
  switch (d.type) {
    case 'membership':
      return reference
        ? {
            type: 'membership',
            organization: d.organization as (typeof MEMBERSHIP_ORGS)[number],
            reference,
            fileId,
          }
        : null;
    case 'business_license':
    case 'resale_certificate':
      return reference || fileId ? { type: d.type, reference, fileId } : null;
    case 'studio_website':
    case 'portfolio':
      return d.url.trim() ? { type: d.type, url: d.url.trim() } : null;
  }
}

export interface LinkRequestFormProps {
  initialProfile: {
    fullName?: string | null;
    company?: string | null;
    website?: string | null;
    practiceType?: string | null;
  } | null;
  initialEvidence: EvidenceItem[] | null;
  submitLabel: string;
  busy: boolean;
  onSubmit: (data: { profile: LinkProfile; evidence: EvidenceItem[] }) => void;
}

/** Datos del diseñador + evidencia (con subida de documentos). Compartido por solicitud e invitación. */
export function LinkRequestForm({
  initialProfile,
  initialEvidence,
  submitLabel,
  busy,
  onSubmit,
}: LinkRequestFormProps) {
  const t = useTranslations('links');
  const [fullName, setFullName] = useState(initialProfile?.fullName ?? '');
  const [company, setCompany] = useState(initialProfile?.company ?? '');
  const [website, setWebsite] = useState(initialProfile?.website ?? '');
  const [practiceType, setPracticeType] = useState<PracticeType>(() => {
    const initial = initialProfile?.practiceType;
    return (PRACTICE_TYPES as readonly string[]).includes(initial ?? '')
      ? (initial as PracticeType)
      : 'interior_design';
  });
  const [rows, setRows] = useState<DraftEvidence[]>(() =>
    initialEvidence && initialEvidence.length > 0 ? initialEvidence.map(toDraft) : [],
  );
  const [uploading, setUploading] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState(false);

  const patch = (key: string, changes: Partial<DraftEvidence>) => {
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...changes } : r)));
  };

  const upload = async (key: string, file: File) => {
    setUploading(key);
    setUploadError(false);
    try {
      const res = await uploadEvidence(file);
      patch(key, { fileId: res.fileId, fileName: res.fileName ?? file.name });
    } catch {
      setUploadError(true);
    } finally {
      setUploading(null);
    }
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const evidence = rows.map(toItem).filter((e): e is EvidenceItem => e !== null);
    onSubmit({
      profile: {
        fullName: fullName.trim(),
        company: company.trim(),
        ...(website.trim() ? { website: website.trim() } : {}),
        practiceType,
      },
      evidence,
    });
  };

  return (
    <form className="grid gap-6" onSubmit={submit}>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">{t('form.profileTitle')}</legend>
        <Field label={t('form.fullName')}>
          {(ids) => (
            <Input
              {...ids}
              required
              maxLength={120}
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
              }}
            />
          )}
        </Field>
        <Field label={t('form.company')}>
          {(ids) => (
            <Input
              {...ids}
              required
              maxLength={160}
              value={company}
              onChange={(e) => {
                setCompany(e.target.value);
              }}
            />
          )}
        </Field>
        <Field label={t('form.website')}>
          {(ids) => (
            <Input
              {...ids}
              type="url"
              placeholder="https://"
              value={website}
              onChange={(e) => {
                setWebsite(e.target.value);
              }}
            />
          )}
        </Field>
        <Field label={t('form.practiceType')}>
          {(ids) => (
            <Select
              value={practiceType}
              onValueChange={(v) => {
                setPracticeType(v as PracticeType);
              }}
            >
              <SelectTrigger {...ids}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRACTICE_TYPES.map((p) => (
                  <SelectItem key={p} value={p}>
                    {t(`practice.${p}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      </fieldset>

      <fieldset className="grid gap-3">
        <legend className="mb-1 text-sm font-semibold">{t('form.evidenceTitle')}</legend>
        <p className="text-sm text-muted-foreground">{t('form.evidenceHint')}</p>
        {rows.map((row) => (
          <div key={row.key} className="grid gap-3 rounded-md border p-3 sm:grid-cols-[14rem_1fr]">
            <Select
              value={row.type}
              onValueChange={(v) => {
                patch(row.key, { type: v as EvidenceType });
              }}
            >
              <SelectTrigger aria-label={t('form.evidenceTitle')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EVIDENCE_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {t(`evidenceType.${type}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="grid gap-2">
              {row.type === 'studio_website' || row.type === 'portfolio' ? (
                <Input
                  type="url"
                  required
                  aria-label={t('form.url')}
                  placeholder="https://"
                  value={row.url}
                  onChange={(e) => {
                    patch(row.key, { url: e.target.value });
                  }}
                />
              ) : (
                <div className="flex flex-wrap gap-2">
                  {row.type === 'membership' ? (
                    <Select
                      value={row.organization}
                      onValueChange={(v) => {
                        patch(row.key, { organization: v });
                      }}
                    >
                      <SelectTrigger className="w-28" aria-label={t('form.organization')}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {MEMBERSHIP_ORGS.map((org) => (
                          <SelectItem key={org} value={org}>
                            {org}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : null}
                  <Input
                    className="min-w-40 flex-1"
                    aria-label={t('form.reference')}
                    placeholder={t('form.reference')}
                    required={row.type === 'membership'}
                    maxLength={80}
                    value={row.reference}
                    onChange={(e) => {
                      patch(row.key, { reference: e.target.value });
                    }}
                  />
                  <label className="inline-flex cursor-pointer items-center rounded-md border px-3 text-sm">
                    {uploading === row.key
                      ? t('form.uploading')
                      : row.fileId
                        ? t('form.uploaded', { name: row.fileName || 'PDF' })
                        : t('form.file')}
                    <input
                      type="file"
                      className="sr-only"
                      accept="application/pdf,image/png,image/jpeg,image/webp"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void upload(row.key, file);
                      }}
                    />
                  </label>
                </div>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="justify-self-start"
                onClick={() => {
                  setRows((current) => current.filter((r) => r.key !== row.key));
                }}
              >
                {t('form.remove')}
              </Button>
            </div>
          </div>
        ))}
        {uploadError ? (
          <p role="alert" className="text-sm text-danger">
            {t('error.UPLOAD')}
          </p>
        ) : null}
        {rows.length < MAX_EVIDENCE_ITEMS ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => {
              setRows((current) => [...current, blank()]);
            }}
          >
            {t('form.addEvidence')}
          </Button>
        ) : null}
      </fieldset>

      <Button type="submit" disabled={busy || uploading !== null} className="justify-self-start">
        {busy ? t('form.submitting') : submitLabel}
      </Button>
    </form>
  );
}
