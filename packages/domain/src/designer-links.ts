import { z } from 'zod';

import { isFreeMailDomain } from './auth';

/**
 * Vínculo diseñador ↔ tenant (Prompt 09.5). Sin vínculo aprobado el diseñador explora y ve
 * precios "desde"; con vínculo aprobado ve el precio trade exacto y puede enviar cotización
 * formal. La aprobación protege el margen del dealer, así que las reglas viven aquí (puras,
 * con tests) y el servidor solo las aplica.
 */

// ── Estados y máquina de estados ────────────────────────────────────────────────────────

/** `revoked` es heredado del esquema v1 (Prompt 02): ninguna transición de este flujo lo usa. */
export const LINK_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'definitively_rejected',
  'revoked',
] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];

/** Pseudo-estado "sin vínculo todavía" (la fila no existe). */
export const NO_LINK = 'none' as const;
export type LinkState = LinkStatus | typeof NO_LINK;

export const LINK_ACTIONS = [
  'request',
  'accept_invitation',
  'auto_approve',
  'approve',
  'reject',
  'reject_definitively',
  're_request',
] as const;
export type LinkAction = (typeof LINK_ACTIONS)[number];

export type LinkActorKind = 'designer' | 'tenant' | 'admin' | 'system';
export const LINK_ACTOR_KINDS = ['designer', 'tenant', 'admin', 'system'] as const;

export interface LinkTransition {
  from: LinkState;
  action: LinkAction;
  to: LinkStatus;
  /** Quién puede ejecutarla. */
  actors: readonly LinkActorKind[];
  /** Condición, en palabras (la verifica el servidor con las funciones de abajo). */
  condition: string;
}

/** Tabla única de transiciones válidas: cualquier otra combinación es un error. */
export const LINK_TRANSITIONS: readonly LinkTransition[] = [
  {
    from: NO_LINK,
    action: 'request',
    to: 'pending',
    actors: ['designer'],
    condition: 'Tenant activo y requisitos de su política cumplidos (intento 1 de 2)',
  },
  {
    from: NO_LINK,
    action: 'accept_invitation',
    to: 'pending',
    actors: ['designer'],
    condition: 'Invitación vigente del tenant (no cuenta como intento)',
  },
  {
    from: 'rejected',
    action: 'accept_invitation',
    to: 'pending',
    actors: ['designer'],
    condition: 'El propio tenant lo invita de nuevo (no cuenta como intento)',
  },
  {
    from: 'pending',
    action: 'auto_approve',
    to: 'approved',
    actors: ['system'],
    condition:
      'Política "auto": requisitos cumplidos · "auto_verified_domain" (por defecto): dominio corporativo y evidencia completa',
  },
  {
    from: 'pending',
    action: 'approve',
    to: 'approved',
    actors: ['tenant', 'admin'],
    condition: 'Revisión manual (objetivo < 24 h)',
  },
  {
    from: 'pending',
    action: 'reject',
    to: 'rejected',
    actors: ['tenant', 'admin'],
    condition: 'Al menos un motivo de la lista; "Otro" exige texto',
  },
  {
    from: 'pending',
    action: 'reject_definitively',
    to: 'definitively_rejected',
    actors: ['tenant', 'admin'],
    condition: 'Solo fraude, con descripción obligatoria',
  },
  {
    from: 'rejected',
    action: 'reject_definitively',
    to: 'definitively_rejected',
    actors: ['tenant', 'admin'],
    condition: 'Fraude detectado después del rechazo, con descripción obligatoria',
  },
  {
    from: 'rejected',
    action: 're_request',
    to: 'pending',
    actors: ['designer'],
    condition:
      'Menos de 2 intentos, ≥ 15 días desde el último y corrigió lo que pedían los motivos',
  },
];

export class InvalidLinkTransitionError extends Error {
  constructor(
    readonly from: LinkState,
    readonly action: LinkAction,
  ) {
    super(`Transición inválida: ${from} --${action}-->`);
    this.name = 'InvalidLinkTransitionError';
  }
}

export function findTransition(from: LinkState, action: LinkAction): LinkTransition | undefined {
  return LINK_TRANSITIONS.find((t) => t.from === from && t.action === action);
}

/** Estado siguiente, o lanza si la transición (o el actor) no es válida. */
export function nextLinkStatus(
  from: LinkState,
  action: LinkAction,
  actor?: LinkActorKind,
): LinkStatus {
  const t = findTransition(from, action);
  if (!t || (actor !== undefined && !t.actors.includes(actor))) {
    throw new InvalidLinkTransitionError(from, action);
  }
  return t.to;
}

// ── Política del tenant ─────────────────────────────────────────────────────────────────

/** Qué pide el tenant antes de enviar la solicitud. */
export const LINK_REQUIREMENTS = ['basic', 'basic_optional_evidence', 'evidence_required'] as const;
export type LinkRequirements = (typeof LINK_REQUIREMENTS)[number];
export const DEFAULT_LINK_REQUIREMENTS: LinkRequirements = 'basic_optional_evidence';

/** Cómo decide (valores del enum approval_policy). */
export const APPROVAL_MODES = ['manual', 'auto_verified_domain', 'auto'] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];
export const DEFAULT_APPROVAL_MODE: ApprovalMode = 'auto_verified_domain';

export const linkSettingsSchema = z.object({
  approvalPolicy: z.enum(APPROVAL_MODES),
  linkRequirements: z.enum(LINK_REQUIREMENTS),
});
export type LinkSettings = z.infer<typeof linkSettingsSchema>;

// ── Datos que envía el diseñador ────────────────────────────────────────────────────────

export const PRACTICE_TYPES = [
  'interior_design',
  'architecture',
  'workplace_strategy',
  'kitchen_bath',
  'facility_management',
  'other',
] as const;
export type PracticeType = (typeof PRACTICE_TYPES)[number];

export const MEMBERSHIP_ORGS = ['ASID', 'IIDA', 'AIA', 'NKBA'] as const;
export type MembershipOrg = (typeof MEMBERSHIP_ORGS)[number];

export const EVIDENCE_TYPES = [
  'membership',
  'business_license',
  'resale_certificate',
  'studio_website',
  'portfolio',
] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

/** Credenciales verificables (prueban que es profesional del trade). */
export const CREDENTIAL_TYPES = ['membership', 'business_license', 'resale_certificate'] as const;
export type CredentialType = (typeof CREDENTIAL_TYPES)[number];
const isCredential = (t: EvidenceType): t is CredentialType =>
  (CREDENTIAL_TYPES as readonly string[]).includes(t);

const text = (max: number) => z.string().trim().min(1).max(max);
const httpUrl = z
  .url({ protocol: /^https?$/ })
  .max(500)
  .transform((u) => u.trim());
const fileId = z.uuid();

/** Una pieza de evidencia. Las credenciales llevan número y/o documento adjunto. */
export const evidenceItemSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('membership'),
    organization: z.enum(MEMBERSHIP_ORGS),
    reference: text(80),
    fileId: fileId.optional(),
  }),
  z
    .object({
      type: z.enum(['business_license', 'resale_certificate']),
      reference: text(80).optional(),
      fileId: fileId.optional(),
    })
    .refine((e) => e.reference !== undefined || e.fileId !== undefined, {
      error: 'Indica el número o adjunta el documento',
    }),
  z.object({ type: z.enum(['studio_website', 'portfolio']), url: httpUrl }),
]);
export type EvidenceItem = z.infer<typeof evidenceItemSchema>;

export const linkProfileSchema = z.object({
  fullName: text(120),
  company: text(160),
  website: httpUrl.optional(),
  practiceType: z.enum(PRACTICE_TYPES),
});
export type LinkProfile = z.infer<typeof linkProfileSchema>;

export const MAX_EVIDENCE_ITEMS = 8;

export const linkRequestInputSchema = z.object({
  tenantId: z.uuid(),
  profile: linkProfileSchema,
  evidence: z.array(evidenceItemSchema).max(MAX_EVIDENCE_ITEMS).default([]),
});
export type LinkRequestInput = z.infer<typeof linkRequestInputSchema>;

// ── Evaluación ──────────────────────────────────────────────────────────────────────────

export const isCorporateEmailDomain = (domain: string) => !isFreeMailDomain(domain);

/**
 * Evidencia completa = al menos una credencial verificable (membresía, licencia o
 * certificado de reventa) Y presencia profesional verificable (sitio del estudio o
 * portafolio; vale el sitio web del perfil).
 */
export function isEvidenceComplete(profile: LinkProfile, evidence: readonly EvidenceItem[]) {
  const hasCredential = evidence.some((e) => isCredential(e.type));
  const hasPresence =
    profile.website !== undefined ||
    evidence.some((e) => e.type === 'studio_website' || e.type === 'portfolio');
  return hasCredential && hasPresence;
}

export type MissingRequirement = 'credential';

/** Lo que falta para poder ENVIAR según la política del tenant (los básicos los valida Zod). */
export function missingRequirements(
  requirements: LinkRequirements,
  evidence: readonly EvidenceItem[],
): MissingRequirement[] {
  if (requirements !== 'evidence_required') return [];
  return evidence.some((e) => isCredential(e.type)) ? [] : ['credential'];
}

/** Por qué una solicitud no se aprobó sola (se muestra al tenant en el panel). */
export const MANUAL_REVIEW_REASONS = [
  'manual_policy',
  'generic_email_domain',
  'evidence_incomplete',
  'invitation',
] as const;
export type ManualReviewReason = (typeof MANUAL_REVIEW_REASONS)[number];

export interface LinkEvaluation {
  decision: 'auto_approve' | 'manual_review';
  corporateDomain: boolean;
  evidenceComplete: boolean;
  reasons: ManualReviewReason[];
}

/** Decide si la solicitud se aprueba sola. Pura: mismo input → misma decisión. */
export function evaluateLinkRequest(input: {
  approvalPolicy: ApprovalMode;
  emailDomain: string;
  profile: LinkProfile;
  evidence: readonly EvidenceItem[];
}): LinkEvaluation {
  const corporateDomain = isCorporateEmailDomain(input.emailDomain);
  const evidenceComplete = isEvidenceComplete(input.profile, input.evidence);
  const base = { corporateDomain, evidenceComplete };
  switch (input.approvalPolicy) {
    case 'manual':
      return { ...base, decision: 'manual_review', reasons: ['manual_policy'] };
    case 'auto':
      return { ...base, decision: 'auto_approve', reasons: [] };
    case 'auto_verified_domain': {
      const reasons: ManualReviewReason[] = [];
      if (!corporateDomain) reasons.push('generic_email_domain');
      if (!evidenceComplete) reasons.push('evidence_incomplete');
      return {
        ...base,
        decision: reasons.length === 0 ? 'auto_approve' : 'manual_review',
        reasons,
      };
    }
  }
}

/** Objetivo de servicio para los casos dudosos. */
export const MANUAL_REVIEW_SLA_HOURS = 24;

// ── Rechazo y re-solicitud ──────────────────────────────────────────────────────────────

export const REJECTION_REASONS = [
  'incomplete_evidence',
  'unverifiable_credentials',
  'generic_email',
  'not_trade_professional',
  'outside_territory',
  'duplicate_account',
  'other',
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

/** Qué debe cambiar el diseñador para que la re-solicitud cuente como corregida. */
export const REJECTION_FIXES: Record<RejectionReason, readonly ('evidence' | 'profile')[]> = {
  incomplete_evidence: ['evidence'],
  unverifiable_credentials: ['evidence'],
  // El correo no se cambia aquí: se compensa con una credencial verificable.
  generic_email: ['evidence'],
  not_trade_professional: ['evidence', 'profile'],
  outside_territory: ['profile'],
  duplicate_account: ['evidence', 'profile'],
  other: ['evidence', 'profile'],
};

export const rejectInputSchema = z
  .object({
    linkId: z.uuid(),
    reasons: z.array(z.enum(REJECTION_REASONS)).min(1).max(REJECTION_REASONS.length),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((v) => !v.reasons.includes('other') || (v.note?.length ?? 0) > 0, {
    error: 'El motivo "Otro" necesita una explicación',
    path: ['note'],
  });

/** Rechazo definitivo: SOLO fraude, con descripción obligatoria. */
export const rejectDefinitivelyInputSchema = z.object({
  linkId: z.uuid(),
  fraudDescription: z.string().trim().min(10).max(1000),
  confirm: z.literal(true),
});

export const RE_REQUEST_POLICY = { maxAttempts: 2, minDaysBetween: 15 } as const;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ReRequestBlock =
  | 'DEFINITIVELY_REJECTED'
  | 'MAX_ATTEMPTS'
  | 'TOO_SOON'
  | 'ALREADY_PENDING'
  | 'ALREADY_APPROVED'
  | 'REVOKED';

export interface RequestEligibility {
  allowed: boolean;
  block?: ReRequestBlock;
  /** Desde cuándo puede volver a intentar (solo TOO_SOON). */
  availableAt?: Date;
  attemptsUsed: number;
  attemptsLeft: number;
}

/** ¿Puede este diseñador (re)solicitar el vínculo ahora? */
export function requestEligibility(
  link: { status: LinkStatus; attempts: number; lastAttemptAt: Date | null } | null,
  now: Date,
): RequestEligibility {
  const max = RE_REQUEST_POLICY.maxAttempts;
  if (!link) return { allowed: true, attemptsUsed: 0, attemptsLeft: max };
  const used = link.attempts;
  const left = Math.max(0, max - used);
  const no = (block: ReRequestBlock, availableAt?: Date): RequestEligibility => ({
    allowed: false,
    block,
    attemptsUsed: used,
    attemptsLeft: left,
    ...(availableAt ? { availableAt } : {}),
  });
  switch (link.status) {
    case 'definitively_rejected':
      return no('DEFINITIVELY_REJECTED');
    case 'pending':
      return no('ALREADY_PENDING');
    case 'approved':
      return no('ALREADY_APPROVED');
    case 'revoked':
      return no('REVOKED');
    case 'rejected': {
      if (used >= max) return no('MAX_ATTEMPTS');
      if (link.lastAttemptAt) {
        const availableAt = new Date(
          link.lastAttemptAt.getTime() + RE_REQUEST_POLICY.minDaysBetween * DAY_MS,
        );
        if (now < availableAt) return no('TOO_SOON', availableAt);
      }
      return { allowed: true, attemptsUsed: used, attemptsLeft: left };
    }
  }
}

/** Forma canónica para comparar intentos (orden y espacios no cuentan). */
function canonicalEvidence(evidence: readonly EvidenceItem[]): string[] {
  return evidence
    .map((e) => JSON.stringify(Object.entries(e).sort(([a], [b]) => a.localeCompare(b))))
    .sort();
}
function canonicalProfile(p: LinkProfile): string {
  return JSON.stringify([
    p.fullName.toLowerCase(),
    p.company.toLowerCase(),
    p.website ?? null,
    p.practiceType,
  ]);
}

/**
 * ¿La re-solicitud corrige lo que pedían los motivos del rechazo? Para "evidencia" debe
 * AGREGAR al menos una pieza nueva (cambiar el orden o quitar no cuenta); para "perfil",
 * cambiar algún dato del perfil. Si los motivos admiten varias vías, basta con una.
 */
export function correctsRejection(input: {
  reasons: readonly RejectionReason[];
  previous: { profile: LinkProfile; evidence: readonly EvidenceItem[] };
  next: { profile: LinkProfile; evidence: readonly EvidenceItem[] };
}): { ok: boolean; needs: ('evidence' | 'profile')[] } {
  const prevEvidence = new Set(canonicalEvidence(input.previous.evidence));
  const addedEvidence = canonicalEvidence(input.next.evidence).some((e) => !prevEvidence.has(e));
  const changedProfile =
    canonicalProfile(input.previous.profile) !== canonicalProfile(input.next.profile);
  const changed = { evidence: addedEvidence, profile: changedProfile };
  const reasons = input.reasons.length > 0 ? input.reasons : (['other'] as const);
  const unmet = new Set<'evidence' | 'profile'>();
  for (const reason of reasons) {
    const fixes = REJECTION_FIXES[reason];
    if (!fixes.some((f) => changed[f])) for (const f of fixes) unmet.add(f);
  }
  return { ok: unmet.size === 0, needs: [...unmet] };
}

// ── Precio "desde" ──────────────────────────────────────────────────────────────────────

/**
 * Precio indicativo "desde" para quien no tiene vínculo aprobado: el precio trade
 * redondeado HACIA ABAJO a una banda (nunca revela el exacto y nunca promete de más):
 * < 1.000 → múltiplos de 50 · < 10.000 → de 500 · resto → de 1.000. Entra y sale en string
 * decimal (numeric de Postgres) para no perder centavos.
 */
export function fromPrice(exact: string): string {
  const value = Number(exact);
  if (!Number.isFinite(value) || value <= 0) return '0.00';
  const step = value < 1000 ? 50 : value < 10000 ? 500 : 1000;
  const banded = Math.floor(value / step) * step;
  // Por debajo de la primera banda: entero hacia abajo (sigue sin prometer de más).
  return (banded > 0 ? banded : Math.floor(value)).toFixed(2);
}
