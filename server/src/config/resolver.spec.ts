import type { ConfigValues } from './config-schema.js';
import {
  type GroupNode,
  plainValues,
  type ProfileNode,
  resolve,
} from './resolver.js';

// The example of SPEC 03, with one field per kind of value.
const profiles = new Map<string, ProfileNode>(
  [
    {
      id: 'p-uffici',
      name: 'Uffici',
      config: { host: 'rds-a', usb: false, retries: 3, note: 'x' },
    },
    {
      id: 'p-amm',
      name: 'Amministrazione',
      config: { host: 'rds-c', usb: false, retries: 3, note: 'x' },
    },
  ].map((p) => [p.id, p as unknown as ProfileNode]),
);
const group = (
  id: string,
  parentId: string | null,
  policyMode: GroupNode['policyMode'],
  profileId: string | null = null,
  overrides: object = {},
): [string, GroupNode] => [
  id,
  {
    id,
    parentId,
    name: id,
    policyMode,
    profileId,
    overrides: overrides as ConfigValues,
  },
];
const groups = new Map([
  group('azienda', null, 'NONE'),
  group('uffici', 'azienda', 'ASSIGN', 'p-uffici', { retries: 5 }),
  group('amministrazione', 'uffici', 'ASSIGN', 'p-amm'),
  group('tecnici', 'uffici', 'INHERIT', null, { usb: true }),
  group('magazzino', 'uffici', 'NONE', null, { usb: true }),
  group('scaffali', 'magazzino', 'INHERIT'),
]);
const device = (overrides: object) => ({
  type: 'device' as const,
  id: 'tc',
  name: 'TC',
  overrides: overrides as ConfigValues,
});
const values = (groupId: string, overrides?: object) => {
  const resolution = resolve(
    groups,
    profiles,
    groupId,
    overrides && device(overrides),
  );
  return resolution && plainValues(resolution.values);
};

describe('configuration resolver', () => {
  it('applies the nearest profile, then overrides down the chain, the device last', () => {
    expect(values('tecnici')).toEqual({
      host: 'rds-a',
      usb: true,
      retries: 5,
      note: 'x',
    });
    const resolution = resolve(
      groups,
      profiles,
      'tecnici',
      device({ host: 'rds-b' }),
    )!;
    expect(plainValues(resolution.values)).toEqual({
      host: 'rds-b',
      usb: true,
      retries: 5,
      note: 'x',
    });
    expect(resolution.profile.name).toBe('Uffici');
    expect(resolution.assignedBy.id).toBe('uffici');
    expect(resolution.values.host!.origin).toMatchObject({
      type: 'device',
      id: 'tc',
    });
    expect(resolution.values.usb!.origin).toMatchObject({
      type: 'group',
      id: 'tecnici',
    });
    expect(resolution.values.retries!.origin).toMatchObject({
      type: 'group',
      id: 'uffici',
    });
    expect(resolution.values.note!.origin).toMatchObject({
      type: 'profile',
      id: 'p-uffici',
    });
  });

  it('starts a new chain at a new assignment: no overrides from the ancestors', () => {
    expect(values('amministrazione')).toEqual({
      host: 'rds-c',
      usb: false,
      retries: 3,
      note: 'x',
    });
  });

  it('has no configuration below NONE, overrides included', () => {
    expect(values('azienda')).toBeNull();
    expect(values('magazzino')).toBeNull();
    expect(values('scaffali', { host: 'rds-b' })).toBeNull();
  });

  it('treats false, 0 and empty as explicit values and an absent key as inherit', () => {
    expect(values('tecnici', { usb: false, retries: 0, note: '' })).toEqual({
      host: 'rds-a',
      usb: false,
      retries: 0,
      note: '',
    });
    // Reset = the key is removed: the value of the level above comes back.
    expect(values('tecnici', {})).toMatchObject({ usb: true, retries: 5 });
  });

  it('ignores an override of a field the profile does not have', () => {
    expect(values('tecnici', { removed: true })).not.toHaveProperty('removed');
  });
});
