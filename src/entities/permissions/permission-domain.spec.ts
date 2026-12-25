import { describe, expect, it } from 'vitest';
import { OrganizationDomain } from '../domains/organizations/organization-domain.enum.js';
import { SEEDED_ROLES } from '../domains/roles/seeded-roles.js';
import {
  describePermissionsForDomain,
  effectivePermissions,
  permissionsForDomain,
  permissionsOutsideDomain,
} from './permission-domain.js';
import {
  PERMISSION_REGISTRY,
  type PermissionRegistry,
} from './permission-registry.js';

const KNOWN_DOMAINS = Object.values(OrganizationDomain);

describe('permission registry (backend.md 6.14)', () => {
  it('every permission has a non-empty scope of known domains and a description', () => {
    for (const [key, definition] of Object.entries(PERMISSION_REGISTRY)) {
      expect(definition.scope.length, key).toBeGreaterThan(0);
      for (const domain of definition.scope) {
        expect(KNOWN_DOMAINS, key).toContain(domain);
      }
      expect(definition.description.trim().length, key).toBeGreaterThan(0);
    }
  });

  it('owner-only actions are not permissions (CLAUDE.md sec. 5.6)', () => {
    const keys = Object.keys(PERMISSION_REGISTRY).join(' ');
    for (const ownerOnly of ['team', 'role', 'organization', 'user', 'close']) {
      expect(keys).not.toContain(ownerOnly);
    }
  });

  it('the domain filter returns only matching permissions', () => {
    expect(permissionsForDomain(OrganizationDomain.Internal).sort()).toEqual(
      Object.keys(PERMISSION_REGISTRY).sort(),
    );
    expect(permissionsForDomain(OrganizationDomain.Investor)).toEqual([]);
    expect(permissionsForDomain(OrganizationDomain.Investee)).toEqual([]);
  });

  it('role screens receive only matching permissions, with their descriptions', () => {
    const described = describePermissionsForDomain(OrganizationDomain.Internal);
    expect(described.length).toBe(Object.keys(PERMISSION_REGISTRY).length);
    for (const item of described) expect(item.description).not.toBe('');
    expect(describePermissionsForDomain(OrganizationDomain.Investor)).toEqual([]);
  });
});

describe('effective permissions', () => {
  it('an owner holds every permission of their domain', () => {
    expect(
      effectivePermissions({
        domain: OrganizationDomain.Internal,
        isOwner: true,
        rolePermissions: [],
      }).sort(),
    ).toEqual(Object.keys(PERMISSION_REGISTRY).sort());
  });

  it('an investor or investee owner holds nothing, because no permission applies to their domain', () => {
    for (const domain of [OrganizationDomain.Investor, OrganizationDomain.Investee]) {
      expect(
        effectivePermissions({ domain, isOwner: true, rolePermissions: [] }),
      ).toEqual([]);
    }
  });

  it('a staff member holds only their role permissions, limited to the domain', () => {
    expect(
      effectivePermissions({
        domain: OrganizationDomain.Internal,
        isOwner: false,
        rolePermissions: ['report.review', 'not.a.permission'],
      }),
    ).toEqual(['report.review']);
  });

  it('a role permission grants nothing in a domain its scope does not include', () => {
    expect(
      effectivePermissions({
        domain: OrganizationDomain.Investor,
        isOwner: false,
        rolePermissions: ['report.review'],
      }),
    ).toEqual([]);
  });

  it('a permission whose scope no longer includes the domain grants nothing, even to the owner', () => {
    const registry: PermissionRegistry = {
      'thing.do': {
        scope: [OrganizationDomain.Investor],
        description: 'Does a thing',
      },
    };
    expect(
      effectivePermissions(
        {
          domain: OrganizationDomain.Internal,
          isOwner: true,
          rolePermissions: ['thing.do'],
        },
        registry,
      ),
    ).toEqual([]);
  });

  it('a permission with an empty or unknown scope is available to nobody', () => {
    const registry = {
      'empty.scope': { scope: [], description: 'No scope' },
      'unknown.scope': {
        scope: ['MARS' as OrganizationDomain],
        description: 'Unknown scope',
      },
    } satisfies PermissionRegistry;
    for (const domain of KNOWN_DOMAINS) {
      expect(permissionsForDomain(domain, registry)).toEqual([]);
    }
  });
});

describe('role validation helper', () => {
  it('flags permissions outside the domain and unknown keys, and accepts a clean list', () => {
    expect(
      permissionsOutsideDomain(['report.review'], OrganizationDomain.Internal),
    ).toEqual([]);
    expect(
      permissionsOutsideDomain(['report.review'], OrganizationDomain.Investor),
    ).toEqual(['report.review']);
    expect(
      permissionsOutsideDomain(['nope'], OrganizationDomain.Internal),
    ).toEqual(['nope']);
  });
});

describe('seeded roles (README sec. 3, who can do what)', () => {
  const roleByCode = (code: string) => SEEDED_ROLES.find((r) => r.code === code)!;

  it('the Monitoring Officer creates transactions and records monitoring, and cannot verify, repay or resolve', () => {
    const officer = roleByCode('MONITORING_OFFICER').permissions;
    expect(officer.sort()).toEqual(['monitoring.record', 'transaction.manage']);
  });

  it('the Reviewer verifies, handles repayments and resolves alerts, and cannot record monitoring', () => {
    const reviewer = roleByCode('REVIEWER').permissions;
    expect(reviewer.sort()).toEqual([
      'alert.resolve',
      'repayment.manage',
      'report.review',
    ]);
  });

  it('every seeded role holds only registry permissions that apply to its domain', () => {
    for (const role of SEEDED_ROLES) {
      expect(permissionsOutsideDomain(role.permissions, role.domain), role.code).toEqual([]);
    }
  });

  it('every permission is held by at least one role, so none is dead', () => {
    const held = new Set(SEEDED_ROLES.flatMap((r) => r.permissions));
    for (const key of Object.keys(PERMISSION_REGISTRY)) {
      expect(held.has(key as never), key).toBe(true);
    }
  });
});
