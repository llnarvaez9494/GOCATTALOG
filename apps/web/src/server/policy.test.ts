import { USER_ROLES } from '@gocattalog/domain';
import { describe, expect, it } from 'vitest';

import { canViewTradePrices, PERMISSIONS, scopeOf, type Permission } from './policy';

describe('matriz de permisos', () => {
  it('cada permiso define un alcance para los 4 roles', () => {
    for (const [permission, row] of Object.entries(PERMISSIONS)) {
      for (const role of USER_ROLES) {
        expect(row[role], `${permission}/${role}`).toMatch(
          /^(all|own_tenant|linked_tenants|own_account|none)$/,
        );
      }
    }
  });

  it('solo el admin tiene alcance global', () => {
    for (const permission of Object.keys(PERMISSIONS) as Permission[]) {
      for (const role of ['manufacturer', 'dealer', 'designer'] as const) {
        expect(scopeOf(permission, role)).not.toBe('all');
      }
    }
  });

  it('fabricante y dealer nunca salen de su tenant; el diseñador solo lee tenants vinculados', () => {
    expect(scopeOf('tenant.data.read', 'manufacturer')).toBe('own_tenant');
    expect(scopeOf('tenant.data.read', 'dealer')).toBe('own_tenant');
    expect(scopeOf('tenant.data.read', 'designer')).toBe('linked_tenants');
    expect(scopeOf('user.role.change', 'manufacturer')).toBe('none');
    expect(scopeOf('designer_link.approve', 'designer')).toBe('none');
  });

  it('precio trade: solo con acceso total o vínculo aprobado', () => {
    expect(canViewTradePrices('full')).toBe(true);
    expect(canViewTradePrices('linked')).toBe(true);
    expect(canViewTradePrices('none')).toBe(false);
  });
});
