import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DEFAULT_CONFIG } from '../src/config/config-schema.js';
import type {
  Configuration,
  GroupSummary,
  Preview,
  ProfileSummary,
} from '../src/config/config.types.js';
import { ROOT_GROUP_ID } from '../src/config/tree.js';
import type { DeviceSummary } from '../src/devices/devices.types.js';
import { PrismaService } from '../src/prisma.service.js';
import {
  createUser,
  enroll,
  enrollmentToken,
  login,
  setEnrollment,
  startApp,
} from './app.js';

const AUTOLOGIN = 'session.autologin';
const USER = 'session.userName';
const ADMIN = 'session.adminName';

describe('groups, profiles and effective configuration', () => {
  const password = 'correct horse battery staple';
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let viewer: string;
  let tc1: string;
  let tc2: string;
  let uffici: string;
  let tecnici: string;
  let pUffici: string;
  let pAmm: string;

  const http = () => request(app.getHttpServer());
  const get = async <T>(path: string, cookie = admin): Promise<T> =>
    (await http().get(`/api/${path}`).set('Cookie', cookie).expect(200))
      .body as T;
  const send = (
    method: 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
    cookie = admin,
  ) => http()[method](`/api/${path}`).set('Cookie', cookie).send(body);
  const preview = async (path: string, body: object): Promise<Preview> =>
    (await send('post', `${path}/preview`, body).expect(200)).body as Preview;
  /** Preview, then save at the previewed revision, as the console does. */
  const save = async (path: string, body: object): Promise<Preview> => {
    const result = await preview(path, body);
    const response = await send('patch', path, {
      ...body,
      revision: result.revision,
    });
    expect(response.status).toBeLessThan(300);
    return result;
  };
  const createGroup = async (name: string, parentId: string) => {
    await send('post', 'groups', { name, parentId }).expect(204);
    const groups = await get<GroupSummary[]>('groups');
    return groups.find((g) => g.name === name && g.parentId === parentId)!.id;
  };
  const createProfile = async (name: string, config = DEFAULT_CONFIG) =>
    (
      (
        await send('post', 'profiles', {
          name,
          config,
          adminPassword: 'admin password 2026',
        }).expect(201)
      ).body as ProfileSummary
    ).id;
  const effective = async (deviceId: string) => {
    const { inherited, overrides } = await get<Configuration>(
      `devices/${deviceId}/configuration`,
    );
    return (
      inherited && {
        ...Object.fromEntries(
          Object.entries(inherited).map(([key, { value }]) => [key, value]),
        ),
        ...overrides,
      }
    );
  };
  const stored = (id: string) =>
    prisma.device.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    await prisma.device.deleteMany();
    await prisma.group.deleteMany({ where: { id: { not: ROOT_GROUP_ID } } });
    await prisma.user.deleteMany();
    await prisma.settings.update({
      where: { id: 1 },
      data: { companyName: 'Esempio', managerUrl: 'http://192.0.2.1:5173' },
    });
    await createUser(app, 'admin@example.test', password, 'admin');
    await createUser(app, 'viewer@example.test', password, 'viewer');
    admin = await login(app, 'admin@example.test', password);
    viewer = await login(app, 'viewer@example.test', password);
    const token = await enrollmentToken(app, admin);
    for (const assign of [
      (id: string) => (tc1 = id),
      (id: string) => (tc2 = id),
    ]) {
      const { deviceId } = await enroll(app, token);
      await setEnrollment(app, admin, deviceId, 'registered').expect(200);
      assign(deviceId);
    }
  });

  afterAll(() => app.close());

  it('puts new devices under the company root, without a profile', async () => {
    const groups = await get<GroupSummary[]>('groups');
    expect(groups).toEqual([
      expect.objectContaining({
        id: ROOT_GROUP_ID,
        parentId: null,
        name: 'Esempio',
        policyMode: 'NONE',
        profile: null,
      }),
    ]);
    const devices = await get<DeviceSummary[]>('devices');
    expect(
      devices.map((d) => [d.groupId, d.profile, d.desiredRevision]),
    ).toEqual([
      [ROOT_GROUP_ID, null, 0],
      [ROOT_GROUP_ID, null, 0],
    ]);
    expect(await effective(tc1)).toBeNull();
  });

  it('accepts only complete, valid profiles', async () => {
    const missing = await send('post', 'profiles', {
      name: 'Incompleto',
      config: { [AUTOLOGIN]: true, extra: 1 },
    }).expect(400);
    expect(missing.body.errors).toMatchObject({
      [USER]: ['Campo obbligatorio.'],
      extra: ['Campo non previsto.'],
    });
    const sameAccounts = await send('post', 'profiles', {
      name: 'Doppio',
      config: { ...DEFAULT_CONFIG, [ADMIN]: DEFAULT_CONFIG[USER] },
    }).expect(400);
    expect(sameAccounts.body.errors).toHaveProperty([ADMIN]);
    pUffici = await createProfile('P-Uffici');
    pAmm = await createProfile('P-Amministrazione', {
      ...DEFAULT_CONFIG,
      [USER]: 'contabile',
    });
    await send('post', 'profiles', {
      name: 'P-Uffici',
      config: DEFAULT_CONFIG,
    }).expect(400);
  });

  it('resolves the two-level example with group and device overrides', async () => {
    uffici = await createGroup('Uffici', ROOT_GROUP_ID);
    tecnici = await createGroup('Tecnici', uffici);
    await save(`groups/${uffici}`, {
      policyMode: 'ASSIGN',
      profileId: pUffici,
    });
    await save(`groups/${tecnici}`, { overrides: { [AUTOLOGIN]: false } });
    // Moving into a group with a profile is the first configuration: every field is new.
    const moved = await save(`devices/${tc1}/configuration`, {
      groupId: tecnici,
    });
    expect(moved.devices).toEqual([
      expect.objectContaining({
        id: tc1,
        changes: expect.arrayContaining([
          { key: AUTOLOGIN, from: null, to: false },
        ]),
      }),
    ]);
    await save(`devices/${tc2}/configuration`, {
      groupId: tecnici,
      overrides: { [USER]: 'operatore' },
    });

    expect(await effective(tc1)).toEqual({
      ...DEFAULT_CONFIG,
      [AUTOLOGIN]: false,
    });
    expect(await effective(tc2)).toEqual({
      ...DEFAULT_CONFIG,
      [AUTOLOGIN]: false,
      [USER]: 'operatore',
    });
    const configuration = await get<Configuration>(
      `devices/${tc2}/configuration`,
    );
    expect(configuration).toMatchObject({
      profile: { id: pUffici, name: 'P-Uffici' },
      assignedBy: { id: uffici, name: 'Uffici' },
      overrides: { [USER]: 'operatore' },
      inherited: {
        [AUTOLOGIN]: {
          value: false,
          origin: { type: 'group', name: 'Tecnici' },
        },
        [USER]: {
          value: 'utente',
          origin: { type: 'profile', name: 'P-Uffici' },
        },
      },
    });
    const device = (await get<DeviceSummary[]>('devices')).find(
      (d) => d.id === tc2,
    )!;
    expect(device).toMatchObject({
      enrollment: 'registered',
      groupId: tecnici,
      profile: { id: pUffici },
      desiredRevision: 1,
    });
    expect((await stored(tc2)).desiredConfig).toEqual(await effective(tc2));
  });

  it('changes a profile without overwriting overrides, one revision per real change', async () => {
    const result = await save(`profiles/${pUffici}`, {
      config: { ...DEFAULT_CONFIG, [AUTOLOGIN]: true, [USER]: 'cassa' },
    });
    // TC-002 overrides the only field that changes: it is not a recipient.
    expect(result.devices).toEqual([
      expect.objectContaining({
        id: tc1,
        changes: [{ key: USER, from: 'utente', to: 'cassa' }],
      }),
    ]);
    expect(await effective(tc1)).toMatchObject({
      [AUTOLOGIN]: false,
      [USER]: 'cassa',
    });
    expect(await effective(tc2)).toMatchObject({ [USER]: 'operatore' });
    expect((await stored(tc1)).desiredRevision).toBe(2);
    expect((await stored(tc2)).desiredRevision).toBe(1);
    const profile = await get<ProfileSummary>(`profiles/${pUffici}`);
    expect(profile).toMatchObject({ groupCount: 1, deviceCount: 2 });
  });

  it('keeps an explicit false and resets a field by removing its override', async () => {
    // Same value as the level above, still an override.
    await save(`devices/${tc1}/configuration`, {
      overrides: { [AUTOLOGIN]: false },
    });
    const reset = await save(`groups/${tecnici}`, { overrides: {} });
    expect(reset.devices.map((d) => d.id)).toEqual([tc2]);
    expect(await effective(tc1)).toMatchObject({ [AUTOLOGIN]: false });
    expect(await effective(tc2)).toMatchObject({ [AUTOLOGIN]: true });
    await save(`devices/${tc1}/configuration`, { overrides: {} });
    expect(await effective(tc1)).toMatchObject({ [AUTOLOGIN]: true });
    // The shared profile was never touched by the overrides.
    const profile = await get<ProfileSummary>(`profiles/${pUffici}`);
    expect(profile.config[AUTOLOGIN]).toBe(true);
  });

  it('stops the chain with NONE and starts an independent one with a new assignment', async () => {
    await save(`groups/${uffici}`, { overrides: { [AUTOLOGIN]: false } });
    const before = await stored(tc1);
    const stopped = await save(`groups/${tecnici}`, { policyMode: 'NONE' });
    expect(stopped.devices).toHaveLength(2);
    expect(stopped.devices[0]!.changes).toContainEqual({
      key: AUTOLOGIN,
      from: false,
      to: null,
    });
    expect(await effective(tc1)).toBeNull();
    // Without a profile the last valid configuration stays, at the same revision.
    expect(await stored(tc1)).toMatchObject({
      desiredConfig: before.desiredConfig,
      desiredRevision: before.desiredRevision,
    });
    const groups = await get<GroupSummary[]>('groups');
    expect(groups.find((g) => g.id === tecnici)!.profile).toBeNull();

    await save(`groups/${tecnici}`, { policyMode: 'ASSIGN', profileId: pAmm });
    // P-Amministrazione as it is: the override of Uffici belongs to the other chain.
    expect(await effective(tc1)).toEqual({
      ...DEFAULT_CONFIG,
      [USER]: 'contabile',
    });
    expect(await effective(tc2)).toMatchObject({
      [AUTOLOGIN]: true,
      [USER]: 'operatore',
    });
    const draft = await get<Configuration>(
      `groups/${tecnici}/configuration?policyMode=INHERIT`,
    );
    expect(draft.profile).toMatchObject({ id: pUffici });
    expect(draft.inherited![AUTOLOGIN]).toMatchObject({
      value: false,
      origin: { type: 'group', name: 'Uffici' },
    });
  });

  it('rejects an override that makes the effective configuration invalid', async () => {
    const response = await send(
      'post',
      `devices/${tc2}/configuration/preview`,
      {
        overrides: { [USER]: 'operatore', [ADMIN]: 'operatore' },
      },
    ).expect(400);
    expect(response.body.errors).toHaveProperty([ADMIN]);
    await send('post', `groups/${tecnici}/preview`, {
      overrides: { [USER]: '' },
    }).expect(400);
    await send('post', `groups/${tecnici}/preview`, {
      overrides: { [AUTOLOGIN]: 'no' },
    }).expect(400);
  });

  it('allows no cycle, orphan or implicit deletion', async () => {
    const { revision } = await preview(`groups/${tecnici}`, {
      policyMode: 'NONE',
    });
    await send('patch', `groups/${uffici}`, {
      parentId: tecnici,
      revision,
    }).expect(409);
    await send('patch', `groups/${uffici}`, {
      parentId: uffici,
      revision,
    }).expect(409);
    await send('patch', `groups/${ROOT_GROUP_ID}`, {
      parentId: uffici,
      revision,
    }).expect(409);
    await send('patch', `groups/${ROOT_GROUP_ID}`, {
      policyMode: 'INHERIT',
      revision,
    }).expect(409);
    await send('patch', `groups/${uffici}`, {
      parentId: '11111111-1111-4111-8111-111111111111',
      revision,
    }).expect(400);
    await send('post', 'groups', { name: 'Tecnici', parentId: uffici }).expect(
      409,
    );
    await send('delete', `groups/${ROOT_GROUP_ID}`).expect(409);
    await send('delete', `groups/${uffici}`).expect(409); // has a subgroup
    await send('delete', `groups/${tecnici}`).expect(409); // has devices
    await send('delete', `profiles/${pAmm}`).expect(409); // assigned to Tecnici
    const empty = await createGroup('Vuoto', uffici);
    await send('delete', `groups/${empty}`).expect(204);
  });

  it('moves a group with its devices, without touching their lifecycle', async () => {
    await save(`groups/${tecnici}`, { policyMode: 'INHERIT' });
    const moved = await save(`groups/${tecnici}`, { parentId: ROOT_GROUP_ID });
    expect(moved.devices).toHaveLength(2);
    const devices = await get<DeviceSummary[]>('devices');
    expect(devices.map((d) => [d.enrollment, d.groupId, d.profile])).toEqual([
      ['registered', tecnici, null],
      ['registered', tecnici, null],
    ]);
    await save(`groups/${tecnici}`, { parentId: uffici });
    expect(await effective(tc1)).toMatchObject({ [AUTOLOGIN]: false });
  });

  it('refuses a save whose preview is stale, also when two admins save together', async () => {
    const a = await createGroup('A', ROOT_GROUP_ID);
    const b = await createGroup('B', ROOT_GROUP_ID);
    const { revision } = await preview(`groups/${a}`, { parentId: b });
    await send('patch', `groups/${a}`, { parentId: b }).expect(409); // no preview
    // Each move is fine alone; together they would make a cycle.
    const responses = await Promise.all([
      send('patch', `groups/${a}`, { parentId: b, revision }),
      send('patch', `groups/${b}`, { parentId: a, revision }),
    ]);
    expect(responses.map((r) => r.status).sort((x, y) => x - y)).toEqual([
      204, 409,
    ]);
    await send('patch', `profiles/${pUffici}`, {
      config: DEFAULT_CONFIG,
      revision,
    }).expect(409);
    // A new name changes no configuration: no preview needed.
    await send('patch', `groups/${a}`, { name: 'A2' }).expect(204);
  });

  it('configures a device when it is approved; a revoked one leaves its deleted group for the root', async () => {
    await save(`groups/${ROOT_GROUP_ID}`, {
      policyMode: 'ASSIGN',
      profileId: pUffici,
    });
    const { deviceId } = await enroll(app, await enrollmentToken(app, admin));
    expect((await stored(deviceId)).desiredRevision).toBe(0); // pending: not managed yet
    await setEnrollment(app, admin, deviceId, 'registered').expect(200);
    expect(await stored(deviceId)).toMatchObject({
      desiredRevision: 1,
      desiredConfig: (await get<ProfileSummary>(`profiles/${pUffici}`)).config,
    });

    const group = await createGroup('Dismessi', ROOT_GROUP_ID);
    await save(`devices/${deviceId}/configuration`, { groupId: group });
    await setEnrollment(app, admin, deviceId, 'revoked').expect(200);
    // History only: neither moved nor customised, also through the API.
    for (const body of [{ groupId: ROOT_GROUP_ID }, { overrides: {} }]) {
      await send(
        'post',
        `devices/${deviceId}/configuration/preview`,
        body,
      ).expect(409);
    }
    await send('delete', `groups/${group}`).expect(204);
    expect((await stored(deviceId)).groupId).toBe(ROOT_GROUP_ID);
    await send('post', `devices/${ROOT_GROUP_ID}/configuration/preview`, {
      overrides: {},
    }).expect(404);
    await prisma.device.delete({ where: { id: deviceId } });
    await save(`groups/${ROOT_GROUP_ID}`, { policyMode: 'NONE' });
  });

  it('stores wallpapers by hash and accepts only uploaded ones', async () => {
    const png = Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      Buffer.from('test image'),
    ]);
    const upload = (body: Buffer, type: string, cookie = admin) =>
      http()
        .post('/api/assets')
        .set('Cookie', cookie)
        .set('Content-Type', type)
        .send(body);
    const { sha256 } = (await upload(png, 'image/png').expect(201)).body as {
      sha256: string;
    };
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    // The agent's download: public, the same bytes, the type from the content.
    const image = await http().get(`/api/agent/assets/${sha256}`).expect(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(image.body as Buffer, png)).toBe(0);
    await upload(Buffer.from('not an image'), 'image/png').expect(400);
    await upload(png, 'image/png', viewer).expect(403);
    await http()
      .get(`/api/agent/assets/${'0'.repeat(64)}`)
      .expect(404);

    const missing = await send('post', `groups/${tecnici}/preview`, {
      overrides: { 'desktop.wallpaper': 'f'.repeat(64) },
    }).expect(400);
    expect(missing.body.errors).toHaveProperty(['desktop.wallpaper']);
    await send('post', `groups/${tecnici}/preview`, {
      overrides: { 'desktop.wallpaper': sha256 },
    }).expect(200);
  });

  it('lets every role read and only admins change', async () => {
    expect(await get<GroupSummary[]>('groups', viewer)).not.toHaveLength(0);
    expect(await get<ProfileSummary[]>('profiles', viewer)).toHaveLength(2);
    await get<Configuration>(`devices/${tc1}/configuration`, viewer);
    const writes: [Parameters<typeof send>[0], string, object?][] = [
      ['post', 'groups', { name: 'X', parentId: ROOT_GROUP_ID }],
      ['patch', `groups/${tecnici}`, { name: 'X' }],
      ['post', `groups/${tecnici}/preview`, { policyMode: 'NONE' }],
      ['delete', `groups/${tecnici}`],
      ['post', 'profiles', { name: 'X', config: DEFAULT_CONFIG }],
      ['patch', `profiles/${pUffici}`, { name: 'X' }],
      ['delete', `profiles/${pUffici}`],
      ['patch', `devices/${tc1}/configuration`, { overrides: {} }],
    ];
    for (const [method, path, body] of writes) {
      await send(method, path, body, viewer).expect(403);
    }
    await http().get('/api/groups').expect(401);
  });
});
