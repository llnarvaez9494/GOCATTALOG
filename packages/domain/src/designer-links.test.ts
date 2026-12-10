import { describe, expect, it } from 'vitest';

import {
  InvalidLinkTransitionError,
  LINK_ACTIONS,
  LINK_STATUSES,
  LINK_TRANSITIONS,
  NO_LINK,
  correctsRejection,
  evaluateLinkRequest,
  evidenceItemSchema,
  fromPrice,
  isEvidenceComplete,
  linkRequestInputSchema,
  missingRequirements,
  nextLinkStatus,
  rejectDefinitivelyInputSchema,
  rejectInputSchema,
  requestEligibility,
  type EvidenceItem,
  type LinkProfile,
  type LinkState,
} from './designer-links';

const profile: LinkProfile = {
  fullName: 'Alex Rivera',
  company: 'Arc Studio',
  practiceType: 'interior_design',
};
const membership: EvidenceItem = { type: 'membership', organization: 'IIDA', reference: 'M-1234' };
const site: EvidenceItem = { type: 'studio_website', url: 'https://arc.example.com' };
const complete = [membership, site];
const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-10T12:00:00Z');

describe('máquina de estados del vínculo: una prueba por transición', () => {
  it('none --request--> pending (diseñador)', () => {
    expect(nextLinkStatus(NO_LINK, 'request', 'designer')).toBe('pending');
  });
  it('none --accept_invitation--> pending (diseñador)', () => {
    expect(nextLinkStatus(NO_LINK, 'accept_invitation', 'designer')).toBe('pending');
  });
  it('rejected --accept_invitation--> pending (el tenant lo vuelve a invitar)', () => {
    expect(nextLinkStatus('rejected', 'accept_invitation', 'designer')).toBe('pending');
  });
  it('pending --auto_approve--> approved (solo el sistema)', () => {
    expect(nextLinkStatus('pending', 'auto_approve', 'system')).toBe('approved');
    expect(() => nextLinkStatus('pending', 'auto_approve', 'tenant')).toThrow(
      InvalidLinkTransitionError,
    );
  });
  it('pending --approve--> approved (tenant o admin, nunca el diseñador)', () => {
    expect(nextLinkStatus('pending', 'approve', 'tenant')).toBe('approved');
    expect(nextLinkStatus('pending', 'approve', 'admin')).toBe('approved');
    expect(() => nextLinkStatus('pending', 'approve', 'designer')).toThrow();
  });
  it('pending --reject--> rejected', () => {
    expect(nextLinkStatus('pending', 'reject', 'tenant')).toBe('rejected');
  });
  it('pending --reject_definitively--> definitively_rejected', () => {
    expect(nextLinkStatus('pending', 'reject_definitively', 'tenant')).toBe(
      'definitively_rejected',
    );
  });
  it('rejected --reject_definitively--> definitively_rejected', () => {
    expect(nextLinkStatus('rejected', 'reject_definitively', 'admin')).toBe(
      'definitively_rejected',
    );
  });
  it('rejected --re_request--> pending (diseñador)', () => {
    expect(nextLinkStatus('rejected', 're_request', 'designer')).toBe('pending');
  });

  it('todo lo que no está en la tabla es inválido (incluye salir de definitively_rejected)', () => {
    const states: LinkState[] = [NO_LINK, ...LINK_STATUSES];
    let valid = 0;
    for (const from of states) {
      for (const action of LINK_ACTIONS) {
        const listed = LINK_TRANSITIONS.some((t) => t.from === from && t.action === action);
        if (listed) {
          valid += 1;
          continue;
        }
        expect(() => nextLinkStatus(from, action)).toThrow(InvalidLinkTransitionError);
      }
    }
    expect(valid).toBe(LINK_TRANSITIONS.length);
    for (const action of LINK_ACTIONS) {
      expect(() => nextLinkStatus('definitively_rejected', action)).toThrow();
    }
  });
});

describe('evaluateLinkRequest (aprobación automática)', () => {
  it('dominio corporativo + evidencia completa → aprobación automática (política por defecto)', () => {
    const e = evaluateLinkRequest({
      approvalPolicy: 'auto_verified_domain',
      emailDomain: 'arcstudio.example.com',
      profile,
      evidence: complete,
    });
    expect(e).toEqual({
      decision: 'auto_approve',
      corporateDomain: true,
      evidenceComplete: true,
      reasons: [],
    });
  });
  it.each(['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com'])(
    'correo genérico (%s) → revisión manual aunque la evidencia esté completa',
    (domain) => {
      const e = evaluateLinkRequest({
        approvalPolicy: 'auto_verified_domain',
        emailDomain: domain,
        profile,
        evidence: complete,
      });
      expect(e.decision).toBe('manual_review');
      expect(e.reasons).toEqual(['generic_email_domain']);
    },
  );
  it('evidencia incompleta → manual', () => {
    const e = evaluateLinkRequest({
      approvalPolicy: 'auto_verified_domain',
      emailDomain: 'arcstudio.example.com',
      profile,
      evidence: [membership],
    });
    expect(e.reasons).toEqual(['evidence_incomplete']);
  });
  it('política manual → siempre manual; política auto → siempre automática', () => {
    const base = { emailDomain: 'gmail.com', profile, evidence: [] };
    expect(evaluateLinkRequest({ ...base, approvalPolicy: 'manual' }).decision).toBe(
      'manual_review',
    );
    expect(evaluateLinkRequest({ ...base, approvalPolicy: 'auto' }).decision).toBe('auto_approve');
  });
  it('el sitio web del perfil cuenta como presencia profesional', () => {
    expect(
      isEvidenceComplete({ ...profile, website: 'https://arc.example.com' }, [membership]),
    ).toBe(true);
    expect(isEvidenceComplete(profile, [site])).toBe(false);
  });
});

describe('requisitos y validación de evidencia', () => {
  it('evidencia obligatoria exige una credencial verificable', () => {
    expect(missingRequirements('evidence_required', [site])).toEqual(['credential']);
    expect(missingRequirements('evidence_required', [membership])).toEqual([]);
    expect(missingRequirements('basic', [])).toEqual([]);
    expect(missingRequirements('basic_optional_evidence', [])).toEqual([]);
  });
  it('licencia o certificado sin número ni documento es inválido', () => {
    expect(evidenceItemSchema.safeParse({ type: 'business_license' }).success).toBe(false);
    expect(
      evidenceItemSchema.safeParse({ type: 'resale_certificate', reference: 'RC-77' }).success,
    ).toBe(true);
  });
  it('membresía solo de ASID/IIDA/AIA/NKBA y URLs solo http(s)', () => {
    expect(
      evidenceItemSchema.safeParse({ type: 'membership', organization: 'XYZ', reference: '1' })
        .success,
    ).toBe(false);
    expect(
      evidenceItemSchema.safeParse({ type: 'portfolio', url: 'javascript:alert(1)' }).success,
    ).toBe(false);
  });
  it('perfil básico obligatorio', () => {
    expect(
      linkRequestInputSchema.safeParse({
        tenantId: '0a000000-0000-4000-8000-000000000001',
        profile: { fullName: '', company: 'X', practiceType: 'architecture' },
      }).success,
    ).toBe(false);
  });
});

describe('re-solicitud: 2 intentos, 15 días, rechazo definitivo', () => {
  const rejected = (attempts: number, daysAgo: number) => ({
    status: 'rejected' as const,
    attempts,
    lastAttemptAt: new Date(now.getTime() - daysAgo * DAY),
  });
  it('sin vínculo: puede solicitar (2 intentos disponibles)', () => {
    expect(requestEligibility(null, now)).toEqual({
      allowed: true,
      attemptsUsed: 0,
      attemptsLeft: 2,
    });
  });
  it('rechazado tras el 1.er intento y 15 días después: puede volver a solicitar', () => {
    expect(requestEligibility(rejected(1, 15), now).allowed).toBe(true);
  });
  it('menos de 15 días: bloqueado hasta la fecha exacta', () => {
    const r = requestEligibility(rejected(1, 3), now);
    expect(r).toMatchObject({ allowed: false, block: 'TOO_SOON', attemptsLeft: 1 });
    expect(r.availableAt?.toISOString()).toBe('2026-12-22T12:00:00.000Z');
  });
  it('el tercer intento está bloqueado', () => {
    expect(requestEligibility(rejected(2, 60), now)).toMatchObject({
      allowed: false,
      block: 'MAX_ATTEMPTS',
      attemptsLeft: 0,
    });
  });
  it('rechazo definitivo bloquea siempre', () => {
    expect(
      requestEligibility(
        { status: 'definitively_rejected', attempts: 1, lastAttemptAt: null },
        now,
      ),
    ).toMatchObject({ allowed: false, block: 'DEFINITIVELY_REJECTED' });
  });
  it('pendiente o aprobado: no hay nada que solicitar', () => {
    expect(
      requestEligibility({ status: 'pending', attempts: 1, lastAttemptAt: now }, now).block,
    ).toBe('ALREADY_PENDING');
    expect(
      requestEligibility({ status: 'approved', attempts: 1, lastAttemptAt: now }, now).block,
    ).toBe('ALREADY_APPROVED');
  });

  it('la re-solicitud debe corregir lo que pedía el motivo', () => {
    const previous = { profile, evidence: [site] };
    expect(
      correctsRejection({
        reasons: ['incomplete_evidence'],
        previous,
        next: { profile, evidence: [site] },
      }),
    ).toEqual({ ok: false, needs: ['evidence'] });
    // Cambiar el perfil no corrige un problema de evidencia.
    expect(
      correctsRejection({
        reasons: ['incomplete_evidence'],
        previous,
        next: { profile: { ...profile, company: 'Arc Studio LLC' }, evidence: [site] },
      }).ok,
    ).toBe(false);
    expect(
      correctsRejection({
        reasons: ['incomplete_evidence'],
        previous,
        next: { profile, evidence: [site, membership] },
      }).ok,
    ).toBe(true);
    // Reordenar no cuenta como corrección.
    expect(
      correctsRejection({
        reasons: ['unverifiable_credentials'],
        previous: { profile, evidence: complete },
        next: { profile, evidence: [...complete].reverse() },
      }).ok,
    ).toBe(false);
    expect(
      correctsRejection({
        reasons: ['outside_territory'],
        previous,
        next: { profile: { ...profile, company: 'Arc Studio Texas' }, evidence: [site] },
      }).ok,
    ).toBe(true);
  });
});

describe('entradas del tenant', () => {
  const linkId = '0c100000-0000-4000-8000-000000000001';
  it('rechazo: al menos un motivo; "Otro" exige texto', () => {
    expect(rejectInputSchema.safeParse({ linkId, reasons: [] }).success).toBe(false);
    expect(rejectInputSchema.safeParse({ linkId, reasons: ['other'] }).success).toBe(false);
    expect(
      rejectInputSchema.safeParse({ linkId, reasons: ['other'], note: 'Proyecto fuera de mercado' })
        .success,
    ).toBe(true);
  });
  it('rechazo definitivo: solo fraude, con descripción y confirmación', () => {
    expect(
      rejectDefinitivelyInputSchema.safeParse({ linkId, fraudDescription: 'corto', confirm: true })
        .success,
    ).toBe(false);
    expect(
      rejectDefinitivelyInputSchema.safeParse({
        linkId,
        fraudDescription: 'Licencia falsificada, confirmado con el estado',
        confirm: false,
      }).success,
    ).toBe(false);
  });
});

describe('fromPrice (precio "desde")', () => {
  it.each([
    ['395.00', '350.00'],
    ['725.00', '700.00'],
    ['1250.00', '1000.00'],
    ['3950.00', '3500.00'],
    ['12999.99', '12000.00'],
    ['30.00', '30.00'],
  ])('%s → %s (nunca mayor que el exacto)', (exact, from) => {
    expect(fromPrice(exact)).toBe(from);
    expect(Number(fromPrice(exact))).toBeLessThanOrEqual(Number(exact));
  });
});
