import type { ConfigValue, ConfigValues } from './config-schema.js';

export type PolicyMode = 'INHERIT' | 'ASSIGN' | 'NONE';

export interface GroupNode {
  id: string;
  parentId: string | null;
  name: string;
  policyMode: PolicyMode;
  profileId: string | null;
  overrides: ConfigValues;
}

export interface ProfileNode {
  id: string;
  name: string;
  config: ConfigValues;
}

export interface Origin {
  type: 'profile' | 'group' | 'device';
  id: string;
  name: string;
}

export interface Sourced {
  value: ConfigValue;
  origin: Origin;
}

export interface Resolution {
  profile: ProfileNode;
  /** The group that assigns the profile. */
  assignedBy: GroupNode;
  /** Effective value and where it comes from, for every field of the profile. */
  values: Record<string, Sourced>;
}

/**
 * The only place where inheritance is computed (SPEC 03, 12.2). From the group, walk up to the nearest
 * group that assigns a profile or stops inheritance; on the profile apply the overrides from that group
 * down, then `last` (a device's). A present key is an explicit value, whatever it is (false, 0, ''):
 * an absent key inherits. Null means no profile: nothing applies, overrides included.
 */
export function resolve(
  groups: ReadonlyMap<string, GroupNode>,
  profiles: ReadonlyMap<string, ProfileNode>,
  groupId: string,
  last?: Origin & { overrides: ConfigValues },
): Resolution | null {
  const chain: GroupNode[] = [];
  for (
    let group = groups.get(groupId);
    group;
    group = group.parentId ? groups.get(group.parentId) : undefined
  ) {
    if (chain.includes(group)) throw new Error('Cycle in the group tree');
    chain.unshift(group);
    if (group.policyMode !== 'INHERIT') break;
  }
  const assignedBy = chain[0];
  const profile =
    assignedBy?.policyMode === 'ASSIGN'
      ? profiles.get(assignedBy.profileId!)
      : undefined;
  if (!assignedBy || !profile) return null;

  const values: Record<string, Sourced> = {};
  for (const [key, value] of Object.entries(profile.config)) {
    values[key] = {
      value,
      origin: { type: 'profile', id: profile.id, name: profile.name },
    };
  }
  const layers = [
    ...chain.map((group) => ({
      overrides: group.overrides,
      origin: { type: 'group' as const, id: group.id, name: group.name },
    })),
    ...(last
      ? [
          {
            overrides: last.overrides,
            origin: { type: last.type, id: last.id, name: last.name },
          },
        ]
      : []),
  ];
  for (const { overrides, origin } of layers) {
    for (const [key, value] of Object.entries(overrides)) {
      // An override of a field the profile does not have (a removed field) has nothing to override.
      if (key in values) values[key] = { value, origin };
    }
  }
  return { profile, assignedBy, values };
}

export function plainValues(values: Record<string, Sourced>): ConfigValues {
  return Object.fromEntries(
    Object.entries(values).map(([key, { value }]) => [key, value]),
  );
}
