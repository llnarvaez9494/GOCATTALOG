import { eq, schema } from '@gocattalog/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createHarness, SEED_EMAILS, SEED_IDS, type Harness } from '../testing/harness';
import { resolveAppUser } from './users';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

describe('resolveAppUser: reclamo de una cuenta creada por un admin', () => {
  it('dos requests simultáneos del primer login resuelven ambos al mismo usuario', async () => {
    const identity = {
      authUserId: 'auth-race-1',
      email: SEED_EMAILS.dealer,
      emailVerified: true,
    };
    // Ambos buscan por auth_provider_id (no hay), luego ambos intentan el UPDATE: el segundo
    // no toca filas porque el primero ya reclamó la cuenta. Antes del fix devolvía null.
    const [a, b] = await Promise.all([
      resolveAppUser(h.t.db, identity, h.clock.now),
      resolveAppUser(h.t.db, identity, h.clock.now),
    ]);
    expect(a?.id).toBe(SEED_IDS.dealerUser);
    expect(b?.id).toBe(SEED_IDS.dealerUser);

    const row = await h.t.db.query.users.findFirst({
      where: eq(schema.users.id, SEED_IDS.dealerUser),
    });
    expect(row?.authProviderId).toBe('auth-race-1');
  });

  it('otra identidad con el mismo correo no puede reclamar una cuenta ya reclamada', async () => {
    const intruder = { authUserId: 'auth-otro', email: SEED_EMAILS.dealer, emailVerified: true };
    expect(await resolveAppUser(h.t.db, intruder, h.clock.now)).toBeNull();
  });

  it('sin correo verificado no se reclama nada', async () => {
    const unverified = { authUserId: 'auth-x', email: SEED_EMAILS.admin, emailVerified: false };
    expect(await resolveAppUser(h.t.db, unverified, h.clock.now)).toBeNull();
  });
});
