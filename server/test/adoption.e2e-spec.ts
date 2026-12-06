import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import mqtt, { type MqttClient } from 'mqtt';
import request from 'supertest';
import { verify } from 'unixcrypt';
import type {
  ActivityRef,
  ActivitySummary,
  BulkActivityRef,
} from '../src/activities/activities.types.js';
import { DEFAULT_CONFIG } from '../src/config/config-schema.js';
import type { Preview, ProfileSummary } from '../src/config/config.types.js';
import { ROOT_GROUP_ID } from '../src/config/tree.js';
import type {
  DeviceLogsSummary,
  DeviceSummary,
} from '../src/devices/devices.types.js';
import { dynsec } from '../src/dynsec.js';
import { ConsoleEvents } from '../src/events.js';
import { ActivitiesService } from '../src/activities/activities.service.js';
import { MqttService } from '../src/mqtt.service.js';
import { PrismaService } from '../src/prisma.service.js';
import {
  type CommandMessage,
  type Credentials,
  validateCommandMessage,
} from '../src/protocol.js';
import {
  createUser,
  type DeviceCredentials,
  enroll,
  enrollmentToken,
  login,
  setEnrollment,
  startApp,
} from './app.js';

const ADMIN_PASSWORD = 'admin password 2026';
const USER_PASSWORD = 'utente 2026';
const credentials = (command: CommandMessage) =>
  (command.payload as { credentials: Credentials }).credentials;
const topic = (id: string, kind: string) => `thinme/v1/devices/${id}/${kind}`;
const envelope = (type: string, rest: object) =>
  JSON.stringify({
    schemaVersion: 1,
    messageId: randomUUID(),
    type,
    timestamp: new Date().toISOString(),
    ...rest,
  });

interface Agent {
  client: MqttClient;
  commands: (CommandMessage & { retained: boolean })[];
  answer: (commandId: string, payload: object) => Promise<unknown>;
}

describe('adoption, commands and configuration push', () => {
  const password = 'correct horse battery staple';
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let technician: string;
  let first: DeviceCredentials;
  let second: DeviceCredentials;
  let profileId: string;
  const agents: Agent[] = [];

  const http = () => request(app.getHttpServer());
  const get = async <T>(path: string): Promise<T> =>
    (await http().get(`/api/${path}`).set('Cookie', admin).expect(200))
      .body as T;
  const send = (method: 'post' | 'patch', path: string, body?: object) =>
    http()[method](`/api/${path}`).set('Cookie', admin).send(body);
  /** Preview, then save at the previewed revision, as the console does; returns the save's response. */
  const save = async (path: string, body: object, status: number) => {
    const preview = await send('post', `${path}/preview`, body);
    if (preview.status !== 200) {
      expect(preview.status).toBe(status);
      return preview;
    }
    const { revision } = preview.body as Preview;
    return send('patch', path, { ...body, revision }).expect(status);
  };
  const device = (id: string) => get<DeviceSummary>(`devices/${id}`);
  const target = async (activityId: string) =>
    (await get<ActivitySummary[]>('activities')).find(
      (a) => a.id === activityId,
    )!.targets[0]!;

  /** Plays the agent: the device's own identity, its command topic and a live hello. */
  const connectAgent = async (
    { deviceId, password }: DeviceCredentials,
    hello: object = {},
  ): Promise<Agent> => {
    const client = await mqtt.connectAsync(process.env.MQTT_URL!, {
      protocolVersion: 5,
      clientId: deviceId,
      username: deviceId,
      password,
      reconnectPeriod: 0,
      will: {
        topic: topic(deviceId, 'status'),
        payload: Buffer.from(
          envelope('status.offline', { payload: { sessionId: randomUUID() } }),
        ),
        qos: 1,
      },
    });
    const agent: Agent = {
      client,
      commands: [],
      answer: (commandId, payload) =>
        client.publishAsync(
          topic(deviceId, 'result'),
          envelope('command.result', { commandId, payload }),
          { qos: 1 },
        ),
    };
    client.on('message', (_, payload, packet) =>
      agent.commands.push({
        ...(JSON.parse(payload.toString()) as CommandMessage),
        retained: packet.retain,
      }),
    );
    await client.subscribeAsync(topic(deviceId, 'command'), { qos: 1 });
    await client.publishAsync(
      topic(deviceId, 'status'),
      envelope('status.hello', {
        payload: {
          agentVersion: '0.2.0',
          bootId: randomUUID(),
          sessionId: randomUUID(),
          hostname: 'tc',
          osName: 'Ubuntu 26.04 LTS',
          addresses: [],
          capabilities: ['adoption'],
          ...hello,
        },
      }),
      { qos: 1 },
    );
    await vi.waitFor(async () =>
      expect((await device(deviceId)).presence).toBe('online'),
    );
    agents.push(agent);
    return agent;
  };
  const disconnect = async ({ client }: Agent, deviceId: string) => {
    client.stream.destroy(); // the broker publishes the will
    await vi.waitFor(async () =>
      expect((await device(deviceId)).presence).toBe('offline'),
    );
  };

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    await prisma.device.deleteMany();
    await prisma.group.deleteMany({ where: { id: { not: ROOT_GROUP_ID } } });
    await prisma.group.update({
      where: { id: ROOT_GROUP_ID },
      data: { policyMode: 'NONE', profileId: null, overrides: {} },
    });
    await prisma.profile.deleteMany();
    await prisma.user.deleteMany();
    await prisma.settings.update({
      where: { id: 1 },
      data: { managerUrl: 'http://192.0.2.1:5173' },
    });
    await createUser(app, 'admin@example.test', password, 'admin');
    await createUser(app, 'tech@example.test', password, 'technician');
    admin = await login(app, 'admin@example.test', password);
    technician = await login(app, 'tech@example.test', password);
    await vi.waitFor(() => expect(app.get(MqttService).connected).toBe(true));
    const token = await enrollmentToken(app, admin);
    first = await enroll(app, token);
    second = await enroll(app, token);
    for (const { deviceId } of [first, second]) {
      await setEnrollment(app, admin, deviceId, 'registered').expect(200);
    }
  });

  afterAll(async () => {
    // Later test files start from a root without a profile.
    await prisma.group.update({
      where: { id: ROOT_GROUP_ID },
      data: { policyMode: 'NONE', profileId: null },
    });
    await prisma.profile.deleteMany();
    for (const { client } of agents) await client.endAsync(true);
    // The first device was revoked: its identity is already gone.
    await dynsec(app.get(MqttService).client, {
      command: 'deleteClient',
      username: second.deviceId,
    });
    await app.close();
  });

  it('adopts only an online device that can, with a profile and its passwords', async () => {
    const adopt = () =>
      send('post', `devices/${first.deviceId}/adopt`, {
        name: 'TC-001',
        groupId: ROOT_GROUP_ID,
      });
    expect((await adopt().expect(409)).body.message).toMatch(/online/);
    const old = await connectAgent(first, { capabilities: [] });
    expect((await adopt().expect(409)).body.message).toMatch(/agent/);
    await disconnect(old, first.deviceId);
    await connectAgent(first);
    expect((await adopt().expect(409)).body.message).toMatch(/profilo/);

    const noPassword = await send('post', 'profiles', {
      name: 'P-Uffici',
      config: { ...DEFAULT_CONFIG, 'session.autologin': false },
    }).expect(400);
    expect(Object.keys(noPassword.body.errors)).toEqual([
      'adminPassword',
      'userPassword',
    ]);
    const created = await send('post', 'profiles', {
      name: 'P-Uffici',
      config: DEFAULT_CONFIG,
      adminPassword: ADMIN_PASSWORD,
    }).expect(201);
    profileId = (created.body as ProfileSummary).id;
    expect(created.body).toMatchObject({
      adminPasswordSet: true,
      userPasswordSet: false,
    });
    expect(JSON.stringify(created.body)).not.toContain('$6$');
    await save(
      `groups/${ROOT_GROUP_ID}`,
      {
        policyMode: 'ASSIGN',
        profileId,
      },
      204,
    );
    await http()
      .post(`/api/devices/${first.deviceId}/adopt`)
      .set('Cookie', technician)
      .send({ name: 'TC-001', groupId: ROOT_GROUP_ID })
      .expect(403);
  });

  it('sends the adoption once and follows the agent, ignoring duplicate and late answers', async () => {
    const agent = agents.at(-1)!;
    const { activityId } = (
      await send('post', `devices/${first.deviceId}/adopt`, {
        name: 'TC-001',
        groupId: ROOT_GROUP_ID,
      }).expect(202)
    ).body as ActivityRef;
    expect(await device(first.deviceId)).toMatchObject({
      name: 'TC-001',
      enrollment: 'adopting',
    });
    await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
    const [command] = agent.commands;
    expect(validateCommandMessage(command), 'schema').toBe(true);
    const { desiredRevision } = await device(first.deviceId);
    expect(command).toMatchObject({
      type: 'device.adopt',
      commandId: (await target(activityId)).id,
      revision: desiredRevision,
      retained: false,
      payload: { config: DEFAULT_CONFIG },
    });
    expect(
      verify(ADMIN_PASSWORD, credentials(command!).adminPasswordHash),
    ).toBe(true);
    expect(await target(activityId)).toMatchObject({ state: 'dispatched' });
    expect(JSON.stringify(await device(first.deviceId))).not.toContain('$6$');

    await agent.answer(command!.commandId, { state: 'accepted' });
    await agent.answer(command!.commandId, {
      state: 'running',
      phase: 'cleanup',
    });
    await vi.waitFor(async () =>
      expect(await target(activityId)).toMatchObject({
        state: 'running',
        phase: 'cleanup',
      }),
    );
    expect((await device(first.deviceId)).receivedRevision).toBe(
      desiredRevision,
    );
    await agent.answer(command!.commandId, { state: 'succeeded' });
    await agent.answer(command!.commandId, { state: 'accepted' }); // duplicate, late
    await vi.waitFor(async () =>
      expect(await device(first.deviceId)).toMatchObject({
        enrollment: 'adopted',
        appliedRevision: desiredRevision,
      }),
    );
    expect(await target(activityId)).toMatchObject({ state: 'succeeded' });
    await send('post', `devices/${first.deviceId}/adopt`, {
      name: 'TC-001',
      groupId: ROOT_GROUP_ID,
    }).expect(409);
    expect(agent.commands).toHaveLength(1);
  });

  it('keeps the RDP session state the agent reports, without touching presence', async () => {
    const agent = agents.at(-1)!;
    const rdp = {
      state: 'disconnected',
      since: '2026-12-05T17:59:40Z',
      restarts: 1,
      pendingRestart: false,
      lastError: {
        code: 'ERRCONNECT_LOGON_FAILURE',
        at: '2026-12-05T17:59:39Z',
      },
    };
    await agent.client.publishAsync(
      topic(first.deviceId, 'status'),
      envelope('status.rdp', { payload: rdp }),
      { qos: 1 },
    );
    await vi.waitFor(async () =>
      expect((await device(first.deviceId)).rdp).toMatchObject(rdp),
    );
    expect((await device(first.deviceId)).presence).toBe('online');
  });

  it('pushes configuration changes, keeps failures and syncs only on request', async () => {
    const agent = agents.at(-1)!;
    // Renaming the accounts of an adopted device is refused.
    const renamed = await save(
      `profiles/${profileId}`,
      {
        config: { ...DEFAULT_CONFIG, 'session.userName': 'operatore' },
      },
      400,
    );
    expect(renamed.body.errors).toHaveProperty(['session.userName']);
    await save(
      `profiles/${profileId}`,
      {
        config: { ...DEFAULT_CONFIG, 'session.autologin': false },
      },
      400,
    ); // no operational password yet
    await save(
      `profiles/${profileId}`,
      {
        config: { ...DEFAULT_CONFIG, 'session.autologin': false },
        userPassword: USER_PASSWORD,
      },
      200,
    );
    await vi.waitFor(() => expect(agent.commands).toHaveLength(2));
    const push = agent.commands[1]!;
    const { desiredRevision } = await device(first.deviceId);
    expect(push).toMatchObject({
      type: 'config.apply',
      revision: desiredRevision,
      payload: { config: { 'session.autologin': false } },
    });
    expect(verify(USER_PASSWORD, credentials(push).userPasswordHash!)).toBe(
      true,
    );

    await agent.answer(push.commandId, { state: 'accepted' });
    await agent.answer(push.commandId, {
      state: 'failed',
      phase: 'apply',
      error: { code: 'apply', message: 'chpasswd: errore di prova' },
    });
    await vi.waitFor(async () =>
      expect((await device(first.deviceId)).configError).toBe(
        'chpasswd: errore di prova',
      ),
    );
    expect((await device(first.deviceId)).appliedRevision).toBeLessThan(
      desiredRevision,
    );
    // A failed revision is not sent again by itself.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(agent.commands).toHaveLength(2);

    const synced = await http()
      .post(`/api/devices/${first.deviceId}/sync`)
      .set('Cookie', technician)
      .expect(202);
    await vi.waitFor(() => expect(agent.commands).toHaveLength(3));
    const sync = agent.commands[2]!;
    expect(sync).toMatchObject({ revision: desiredRevision });
    expect(sync.commandId).toBe(
      (await target((synced.body as ActivityRef).activityId)).id,
    );
    await send('post', `devices/${first.deviceId}/sync`).expect(409); // one at a time
    await agent.answer(sync.commandId, {
      state: 'succeeded',
      pendingReboot: true,
    });
    await vi.waitFor(async () =>
      expect(await device(first.deviceId)).toMatchObject({
        appliedRevision: desiredRevision,
        configError: null,
        pendingReboot: true,
      }),
    );
  });

  it('sends only the current revision when a device comes back', async () => {
    await disconnect(agents.at(-1)!, first.deviceId);
    const { appliedRevision } = await device(first.deviceId);
    for (const autologin of [true, false]) {
      await save(
        `profiles/${profileId}`,
        {
          config: { ...DEFAULT_CONFIG, 'session.autologin': autologin },
        },
        200,
      );
    }
    const { desiredRevision } = await device(first.deviceId);
    expect(desiredRevision).toBe(appliedRevision + 2);
    const agent = await connectAgent(first, { appliedRevision, adopted: true });
    await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(agent.commands).toEqual([
      expect.objectContaining({
        type: 'config.apply',
        revision: desiredRevision,
      }),
    ]);

    // Refused by the agent as expired (e.g. its clock is ahead): not pushed again in a loop.
    const { commandId } = agent.commands[0]!;
    await agent.answer(commandId, { state: 'expired' });
    await vi.waitFor(async () =>
      expect(
        (await get<ActivitySummary[]>('activities'))
          .flatMap((a) => a.targets)
          .find((t) => t.id === commandId)?.state,
      ).toBe('expired'),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(agent.commands).toHaveLength(1);
  });

  it('reboots one adopted, online device, confirmed by a new boot and without touching its configuration', async () => {
    const reboot = (cookie = technician) =>
      http()
        .post(`/api/devices/${first.deviceId}/reboot`)
        .set('Cookie', cookie);
    // The agent connected in the previous test cannot reboot.
    expect((await reboot().expect(409)).body.message).toMatch(/agent/);
    await disconnect(agents.at(-1)!, first.deviceId);
    expect((await reboot().expect(409)).body.message).toMatch(/online/);
    const { desiredRevision } = await device(first.deviceId);
    const hello = {
      capabilities: ['adoption', 'reboot'],
      adopted: true,
      appliedRevision: desiredRevision,
    };
    const bootId = randomUUID();
    let agent = await connectAgent(first, { ...hello, bootId });
    await createUser(app, 'viewer@example.test', password, 'viewer');
    await reboot(await login(app, 'viewer@example.test', password)).expect(403);
    const before = await device(first.deviceId);
    const audits = () =>
      prisma.auditEvent.count({
        where: { action: 'device.reboot', targetId: first.deviceId },
      });

    // Offline and back in the same boot: no reboot happened, whatever the agent says.
    const sameBoot = (await reboot().expect(202)).body as ActivityRef;
    await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
    const [command] = agent.commands;
    expect(validateCommandMessage(command), 'schema').toBe(true);
    expect(command).toMatchObject({
      type: 'device.reboot',
      commandId: (await target(sameBoot.activityId)).id,
      retained: false,
      payload: {},
    });
    expect(command).not.toHaveProperty('revision');
    expect(await target(sameBoot.activityId)).toMatchObject({
      state: 'dispatched',
      revision: null,
    });
    await reboot().expect(409); // one command at a time
    await agent.answer(command!.commandId, { state: 'accepted' });
    await agent.answer(command!.commandId, {
      state: 'running',
      phase: 'reboot',
    });
    await vi.waitFor(async () =>
      expect(await target(sameBoot.activityId)).toMatchObject({
        state: 'running',
        phase: 'reboot',
      }),
    );
    await disconnect(agent, first.deviceId);
    expect((await target(sameBoot.activityId)).state).toBe('running');
    agent = await connectAgent(first, { ...hello, bootId });
    await agent.answer(command!.commandId, { state: 'succeeded' });
    await vi.waitFor(async () =>
      expect(await target(sameBoot.activityId)).toMatchObject({
        state: 'failed',
        error: 'Il dispositivo non ha annunciato un nuovo avvio.',
      }),
    );

    // Back from another boot: succeeded, once.
    const rebooted = (await reboot(admin).expect(202)).body as ActivityRef;
    await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
    const { commandId } = agent.commands[0]!;
    await agent.answer(commandId, { state: 'accepted' });
    await vi.waitFor(async () =>
      expect((await target(rebooted.activityId)).state).toBe('accepted'),
    );
    await disconnect(agent, first.deviceId);
    agent = await connectAgent(first, { ...hello, bootId: randomUUID() });
    await agent.answer(commandId, { state: 'succeeded' });
    await agent.answer(commandId, { state: 'succeeded' }); // the agent's resend
    await vi.waitFor(async () =>
      expect((await target(rebooted.activityId)).state).toBe('succeeded'),
    );

    // Never accepted: expired by the server and never sent again (the expiry timers, as after a restart).
    const lost = (await reboot().expect(202)).body as ActivityRef;
    await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
    await prisma.activityTarget.updateMany({
      where: { activityId: lost.activityId },
      data: { expiresAt: new Date(Date.now() - 31_000) },
    });
    await app.get(ActivitiesService).onModuleInit();
    await vi.waitFor(async () =>
      expect((await target(lost.activityId)).state).toBe('expired'),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(agent.commands).toHaveLength(1);

    const after = await device(first.deviceId);
    for (const key of [
      'enrollment',
      'desiredRevision',
      'receivedRevision',
      'appliedRevision',
      'configError',
    ] as const) {
      expect(after[key], key).toEqual(before[key]);
    }
    expect(await audits()).toBe(3);
  });

  it('opens remote assistance only as the configuration allows, one session at a time, never exposing its credential', async () => {
    const assist = (action: '' | '/close' = '', cookie = technician) =>
      http()
        .post(`/api/devices/${first.deviceId}/assist${action}`)
        .set('Cookie', cookie);
    const viewer = await login(app, 'viewer@example.test', password);
    await assist('', viewer).expect(403);
    await assist('/close', viewer).expect(403);
    // The agent connected in the previous test cannot share the session.
    expect((await assist().expect(409)).body.message).toMatch(/agent/);
    await disconnect(agents.at(-1)!, first.deviceId);
    expect((await assist().expect(409)).body.message).toMatch(/online/);
    const hello = {
      capabilities: ['adoption', 'reboot', 'assist'],
      adopted: true,
      appliedRevision: (await device(first.deviceId)).desiredRevision,
    };
    const bootId = randomUUID();
    let agent = await connectAgent(first, { ...hello, bootId });
    expect((await assist().expect(403)).body.message).toMatch(/consente/);
    const answered = new Set<string>();
    const answer = async (...payloads: object[]) => {
      const command = await vi.waitFor(() => {
        const next = agent.commands.find((c) => !answered.has(c.commandId));
        expect(next).toBeDefined();
        return next!;
      });
      answered.add(command.commandId);
      for (const payload of payloads) {
        await agent.answer(command.commandId, payload);
      }
      return command;
    };
    /** The policy is configuration: the device gets it like any other change. */
    const allow = async (mode: string) => {
      await save(
        `devices/${first.deviceId}/configuration`,
        { overrides: { 'assist.mode': mode } },
        204,
      );
      await answer({ state: 'succeeded' });
      const { desiredRevision } = await device(first.deviceId);
      await vi.waitFor(async () =>
        expect((await device(first.deviceId)).appliedRevision).toBe(
          desiredRevision,
        ),
      );
      hello.appliedRevision = desiredRevision; // what the agent reports when it connects again
    };
    const sessions = () =>
      prisma.remoteSession.findMany({
        where: { deviceId: first.deviceId },
        orderBy: { createdAt: 'asc' },
      });
    const visible = async () =>
      JSON.stringify([
        await get('activities'),
        await get(`devices/${first.deviceId}`),
        await get(`devices/${first.deviceId}/configuration`),
        await prisma.auditEvent.findMany(),
      ]);

    // View only: the command carries the session's own credential, sent once.
    await allow('view');
    const viewOnly = (await assist().expect(202)).body as ActivityRef;
    const open = await answer();
    expect(validateCommandMessage(open), 'schema').toBe(true);
    expect(open).toMatchObject({
      type: 'assist.open',
      commandId: (await target(viewOnly.activityId)).id,
      retained: false,
      payload: { viewOnly: true, username: 'thinme' },
    });
    expect(open).not.toHaveProperty('revision');
    const secret = (open.payload as { password: string }).password;
    expect(secret).toMatch(/^[\w-]{32}$/);
    await agent.answer(open.commandId, { state: 'accepted' });
    await agent.answer(open.commandId, { state: 'running', phase: 'apply' });
    await agent.answer(open.commandId, { state: 'succeeded' });
    await vi.waitFor(async () =>
      expect((await target(viewOnly.activityId)).state).toBe('succeeded'),
    );
    expect((await assist('', admin).expect(409)).body.message).toMatch(
      /aperta/,
    );
    expect(await sessions()).toEqual([
      expect.objectContaining({
        operatorId: (await prisma.user.findFirstOrThrow({
          where: { email: 'tech@example.test' },
        }))!.id,
        viewOnly: true,
        bootId,
        password: secret,
        endedAt: null,
      }),
    ]);
    expect(await visible()).not.toContain(secret);

    // Termina: the credential is gone from the server at once, the session ends once the agent closed.
    await assist('/close', admin).expect(204);
    expect(await sessions()).toEqual([
      expect.objectContaining({
        password: null,
        endReason: 'closed',
        endedAt: null,
      }),
    ]);
    expect(
      await answer({ state: 'accepted' }, { state: 'succeeded' }),
    ).toMatchObject({ type: 'assist.close', payload: {} });
    await vi.waitFor(async () =>
      expect(await sessions()).toEqual([
        expect.objectContaining({ password: null, endedAt: expect.any(Date) }),
      ]),
    );

    // Control: a session that could not open ends at once, and one never accepted expires.
    await allow('control');
    const before = await device(first.deviceId);
    await assist().expect(202);
    expect(
      await answer(
        { state: 'accepted' },
        {
          state: 'failed',
          phase: 'preflight',
          error: { code: 'preflight', message: 'nessuna sessione grafica' },
        },
      ),
    ).toMatchObject({ payload: { viewOnly: false } });
    await vi.waitFor(async () =>
      expect((await sessions()).at(-1)).toMatchObject({
        password: null,
        endedAt: expect.any(Date),
      }),
    );
    // Interrupted while the sharing was being set up (agent restart): GRD may be listening, so a close follows.
    await assist().expect(202);
    expect(
      await answer(
        { state: 'accepted' },
        { state: 'running', phase: 'apply' },
        {
          state: 'failed',
          error: { code: 'interrupted', message: 'comando interrotto' },
        },
      ),
    ).toMatchObject({ type: 'assist.open' });
    expect(await answer({ state: 'succeeded' })).toMatchObject({
      type: 'assist.close',
    });
    await vi.waitFor(async () =>
      expect((await sessions()).at(-1)).toMatchObject({
        endReason: 'failed',
        password: null,
        endedAt: expect.any(Date),
      }),
    );
    const lost = (await assist().expect(202)).body as ActivityRef;
    const { commandId: lostId } = await answer();
    await prisma.activityTarget.updateMany({
      where: { activityId: lost.activityId },
      data: { expiresAt: new Date(Date.now() - 31_000) },
    });
    await app.get(ActivitiesService).onModuleInit();
    await vi.waitFor(async () =>
      expect((await target(lost.activityId)).state).toBe('expired'),
    );
    expect((await sessions()).at(-1)).toMatchObject({ password: null });
    expect(agent.commands.filter((c) => c.commandId === lostId)).toHaveLength(
      1,
    );

    // Offline ends the access at once; back from the same boot, the agent closes the sharing.
    const opened = async () => {
      await assist().expect(202);
      await answer({ state: 'accepted' }, { state: 'succeeded' });
      await vi.waitFor(async () =>
        expect((await sessions()).at(-1)!.password).not.toBeNull(),
      );
    };
    await opened();
    await disconnect(agent, first.deviceId);
    expect((await sessions()).at(-1)).toMatchObject({
      endReason: 'offline',
      password: null,
      endedAt: null,
    });
    agent = await connectAgent(first, { ...hello, bootId });
    expect(await answer({ state: 'succeeded' })).toMatchObject({
      type: 'assist.close',
    });
    await vi.waitFor(async () =>
      expect((await sessions()).at(-1)!.endedAt).toEqual(expect.any(Date)),
    );
    // A new boot: nothing is shared any more.
    await opened();
    await disconnect(agent, first.deviceId);
    agent = await connectAgent(first, { ...hello, bootId: randomUUID() });
    await vi.waitFor(async () =>
      expect((await sessions()).at(-1)).toMatchObject({
        endReason: 'offline',
        password: null,
        endedAt: expect.any(Date),
      }),
    );
    expect(agent.commands).toEqual([]);

    const after = await device(first.deviceId);
    for (const key of [
      'enrollment',
      'desiredRevision',
      'receivedRevision',
      'appliedRevision',
      'configError',
    ] as const) {
      expect(after[key], key).toEqual(before[key]);
    }
    const audits = async (action: string) =>
      prisma.auditEvent.count({
        where: { action, targetId: first.deviceId },
      });
    expect(await audits('assist.open')).toBe(6);
    expect(await audits('assist.close')).toBe(1);
  });

  it('shuts down and restarts the agent of one device, verified by the agent, never repeated', async () => {
    const power = (action: string, cookie = technician) =>
      http()
        .post(`/api/devices/${first.deviceId}/${action}`)
        .set('Cookie', cookie);
    const viewer = await login(app, 'viewer@example.test', password);
    for (const action of ['shutdown', 'agent-restart']) {
      await power(action, viewer).expect(403);
      // The agent connected in the previous test can only reboot.
      expect((await power(action).expect(409)).body.message).toMatch(/agent/);
    }
    await disconnect(agents.at(-1)!, first.deviceId);
    expect((await power('shutdown').expect(409)).body.message).toMatch(
      /online/,
    );
    const { desiredRevision } = await device(first.deviceId);
    const hello = {
      capabilities: ['adoption', 'reboot', 'shutdown', 'agent_restart'],
      adopted: true,
      appliedRevision: desiredRevision,
    };
    const bootId = randomUUID();
    let agent = await connectAgent(first, { ...hello, bootId });
    const before = await device(first.deviceId);
    // Answers the next command the agent received.
    const answered = new Set<string>();
    const answer = async (...payloads: object[]) => {
      const command = await vi.waitFor(() => {
        const next = agent.commands.find((c) => !answered.has(c.commandId));
        expect(next).toBeDefined();
        return next!;
      });
      answered.add(command.commandId);
      for (const payload of payloads) {
        await agent.answer(command.commandId, payload);
      }
      return command;
    };

    // Shutdown: succeeded when the agent reports it, without waiting for the device to come back.
    const shutdown = (await power('shutdown').expect(202)).body as ActivityRef;
    await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
    const [command] = agent.commands;
    expect(validateCommandMessage(command), 'schema').toBe(true);
    expect(command).toMatchObject({
      type: 'device.shutdown',
      commandId: (await target(shutdown.activityId)).id,
      retained: false,
      payload: {},
    });
    await power('agent-restart').expect(409); // one command at a time
    await answer(
      { state: 'accepted' },
      { state: 'running', phase: 'shutdown' },
      { state: 'succeeded', phase: 'shutdown' },
      { state: 'succeeded', phase: 'shutdown' }, // the agent's resend
    );
    await vi.waitFor(async () =>
      expect(await target(shutdown.activityId)).toMatchObject({
        state: 'succeeded',
        revision: null,
        error: null,
      }),
    );
    await disconnect(agent, first.deviceId);
    expect((await target(shutdown.activityId)).state).toBe('succeeded');

    // Offline before the agent's answer: open and not confirmable, until the agent reports it from the next boot.
    agent = await connectAgent(first, { ...hello, bootId: randomUUID() });
    const unconfirmed = (await power('shutdown').expect(202))
      .body as ActivityRef;
    const { commandId: unconfirmedId } = await answer(
      { state: 'accepted' },
      { state: 'running', phase: 'shutdown' },
    );
    await vi.waitFor(async () =>
      expect((await target(unconfirmed.activityId)).state).toBe('running'),
    );
    await disconnect(agent, first.deviceId);
    await vi.waitFor(async () =>
      expect(await target(unconfirmed.activityId)).toMatchObject({
        state: 'running',
        error: expect.stringMatching(/non confermabile/),
      }),
    );
    agent = await connectAgent(first, { ...hello, bootId: randomUUID() });
    await agent.answer(unconfirmedId, { state: 'succeeded' });
    await vi.waitFor(async () =>
      expect(await target(unconfirmed.activityId)).toMatchObject({
        state: 'succeeded',
        error: null,
      }),
    );

    // Agent restart: a succeeded from the same MQTT session proves nothing.
    const sessionId = randomUUID();
    await disconnect(agent, first.deviceId);
    agent = await connectAgent(first, { ...hello, bootId, sessionId });
    const sameSession = (await power('agent-restart', admin).expect(202))
      .body as ActivityRef;
    expect(
      await answer({ state: 'accepted' }, { state: 'succeeded' }),
    ).toMatchObject({ type: 'agent.restart', payload: {} });
    await vi.waitFor(async () =>
      expect(await target(sameSession.activityId)).toMatchObject({
        state: 'failed',
        error: 'L’agent non si è ricollegato con una nuova sessione.',
      }),
    );

    // From the restarted agent's new session, in the same boot: succeeded, once, and not sent again.
    const restarted = (await power('agent-restart').expect(202))
      .body as ActivityRef;
    const { commandId: restartId } = await answer(
      { state: 'accepted' },
      { state: 'running', phase: 'restart' },
    );
    await disconnect(agent, first.deviceId);
    agent = await connectAgent(first, { ...hello, bootId });
    await agent.answer(restartId, { state: 'succeeded' });
    await agent.answer(restartId, { state: 'succeeded' });
    await vi.waitFor(async () =>
      expect((await target(restarted.activityId)).state).toBe('succeeded'),
    );

    // Never accepted: expired by the server and never sent again.
    const lost = (await power('agent-restart').expect(202)).body as ActivityRef;
    await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
    await prisma.activityTarget.updateMany({
      where: { activityId: lost.activityId },
      data: { expiresAt: new Date(Date.now() - 31_000) },
    });
    await app.get(ActivitiesService).onModuleInit();
    await vi.waitFor(async () =>
      expect((await target(lost.activityId)).state).toBe('expired'),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(agent.commands).toHaveLength(1);

    const after = await device(first.deviceId);
    for (const key of [
      'enrollment',
      'desiredRevision',
      'receivedRevision',
      'appliedRevision',
      'configError',
    ] as const) {
      expect(after[key], key).toEqual(before[key]);
    }
    const audits = async (action: string) =>
      prisma.auditEvent.count({
        where: { action, targetId: first.deviceId },
      });
    expect(await audits('device.shutdown')).toBe(2);
    expect(await audits('agent.restart')).toBe(3);

    // A revoked device gets nothing.
    await setEnrollment(app, admin, first.deviceId, 'revoked').expect(200);
    for (const action of ['reboot', 'shutdown', 'agent-restart']) {
      expect((await power(action).expect(409)).body.message).toMatch(
        /adottato/,
      );
    }
  });

  it('marks a failed adoption, retries it and trusts the agent that reports it adopted', async () => {
    const agent = await connectAgent(second);
    const adopt = () =>
      send('post', `devices/${second.deviceId}/adopt`, {
        name: 'TC-002',
        groupId: ROOT_GROUP_ID,
      }).expect(202);
    await adopt();
    await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
    await agent.answer(agent.commands[0]!.commandId, {
      state: 'failed',
      phase: 'preflight',
      error: { code: 'preflight', message: 'Punto di mount in /home/mario.' },
    });
    await vi.waitFor(async () =>
      expect((await device(second.deviceId)).enrollment).toBe('failed'),
    );
    await adopt();
    await vi.waitFor(() => expect(agent.commands).toHaveLength(2));
    expect(agent.commands[1]!.commandId).not.toBe(agent.commands[0]!.commandId);
    // Its final result was lost; the agent's next hello says it is adopted.
    await disconnect(agent, second.deviceId);
    await connectAgent(second, {
      adopted: true,
      appliedRevision: agent.commands[1]!.revision,
    });
    await vi.waitFor(async () =>
      expect((await device(second.deviceId)).enrollment).toBe('adopted'),
    );
  });
  it('keeps only the latest inventory and refreshes it on request, without touching configuration or identity', async () => {
    await disconnect(agents.at(-1)!, second.deviceId);
    // The previous test left its adoption unanswered.
    await prisma.activityTarget.updateMany({
      where: { deviceId: second.deviceId, state: 'dispatched' },
      data: { state: 'expired' },
    });
    const before = await device(second.deviceId);
    expect(before.inventory).toBeNull();
    const agent = await connectAgent(second, {
      capabilities: ['inventory_refresh'],
      adopted: true,
      appliedRevision: before.desiredRevision,
    });
    const inventory = {
      vendor: 'LENOVO',
      model: 'ThinkCentre M70q',
      serial: null,
      cpuModel: 'Intel(R) Core(TM) i3-10100T CPU @ 3.00GHz',
      cpuCores: 4,
      cpuThreads: 8,
      memoryBytes: 8226963456,
      kernel: '7.0.0-14-generic',
      bootedAt: '2026-12-06T08:12:03Z',
      rootFilesystem: { sizeBytes: 250059350016, availableBytes: 2e11 },
      disks: [
        {
          name: 'nvme0n1',
          model: null,
          sizeBytes: 256060514304,
          rotational: false,
          transport: 'nvme',
        },
      ],
      interfaces: [
        {
          name: 'enp1s0',
          mac: '52:54:00:12:34:56',
          state: 'up',
          addresses: ['192.0.2.10/24'],
        },
      ],
      gateway: '192.0.2.1',
      dns: null,
      software: [
        { name: 'remmina', version: '1.4.43+dfsg-0ubuntu0.26.04.2' },
        { name: 'zoom', version: null },
      ],
    };
    const report = (payload: object) =>
      agent.client.publishAsync(
        topic(second.deviceId, 'status'),
        envelope('status.inventory', { payload }),
        { qos: 1 },
      );
    await report(inventory);
    await vi.waitFor(async () =>
      expect((await device(second.deviceId)).inventory).toEqual({
        ...inventory,
        receivedAt: expect.any(String),
      }),
    );
    // Not a valid snapshot: the previous one stays.
    await report({ ...inventory, serial: undefined, memoryBytes: 1 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await device(second.deviceId)).inventory?.memoryBytes).toBe(
      inventory.memoryBytes,
    );

    const refresh = (cookie = admin) =>
      http()
        .post(`/api/devices/${second.deviceId}/inventory-refresh`)
        .set('Cookie', cookie);
    const viewer = await login(app, 'viewer@example.test', password);
    await refresh(viewer).expect(403);
    const { activityId } = (await refresh().expect(202)).body as ActivityRef;
    await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
    const [command] = agent.commands;
    expect(validateCommandMessage(command), 'schema').toBe(true);
    expect(command).toMatchObject({
      type: 'inventory.refresh',
      retained: false,
      payload: {},
    });
    expect(command).not.toHaveProperty('revision');
    await refresh().expect(409); // one command at a time
    await agent.answer(command!.commandId, { state: 'accepted' });
    await report({ ...inventory, memoryBytes: 16e9 });
    await agent.answer(command!.commandId, { state: 'succeeded' });
    await vi.waitFor(async () =>
      expect(await target(activityId)).toMatchObject({
        state: 'succeeded',
        revision: null,
      }),
    );
    const after = await device(second.deviceId);
    expect(after.inventory).toMatchObject({ memoryBytes: 16e9, serial: null });
    for (const key of [
      'id',
      'enrollment',
      'hostname',
      'groupId',
      'profile',
      'desiredRevision',
      'appliedRevision',
      'configError',
    ] as const) {
      expect(after[key], key).toEqual(before[key]);
    }

    // Offline: the last snapshot stays, and no refresh is queued.
    await disconnect(agent, second.deviceId);
    expect((await device(second.deviceId)).inventory).toEqual(after.inventory);
    expect((await refresh().expect(409)).body.message).toMatch(/online/);
  });

  it('keeps the logs of the latest authorized request only, for admins and technicians', async () => {
    const before = await device(second.deviceId);
    const read = (cookie = technician) =>
      http()
        .post(`/api/devices/${second.deviceId}/logs-read`)
        .set('Cookie', cookie);
    const logs = (cookie = technician) =>
      http().get(`/api/devices/${second.deviceId}/logs`).set('Cookie', cookie);
    // An agent before logs_read stays usable, it just cannot read logs.
    let agent = await connectAgent(second, {
      capabilities: ['inventory_refresh'],
      adopted: true,
      appliedRevision: before.desiredRevision,
    });
    expect((await read().expect(409)).body.message).toMatch(/agent/);
    await disconnect(agent, second.deviceId);
    agent = await connectAgent(second, {
      capabilities: ['inventory_refresh', 'logs_read'],
      adopted: true,
      appliedRevision: before.desiredRevision,
    });

    const viewer = await login(app, 'viewer@example.test', password);
    await read(viewer).expect(403);
    await logs(viewer).expect(403);
    expect((await logs().expect(200)).body).toEqual({
      snapshot: null,
      request: null,
    });

    const events: unknown[] = [];
    const subscription = app
      .get(ConsoleEvents)
      .subscribe((e) => events.push(e));
    const entry = (message: string) => ({
      time: '2026-12-06T10:00:01.123456Z',
      source: 'thinme-agent',
      priority: 6,
      message,
    });
    const report = (commandId: string, entries: object[], extra = {}) =>
      agent.client.publishAsync(
        topic(second.deviceId, 'status'),
        envelope('status.logs', {
          payload: {
            commandId,
            entries,
            truncated: false,
            omitted: 0,
            ...extra,
          },
        }),
        { qos: 1 },
      );
    const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
    const nextCommand = async () => {
      await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
      const command = agent.commands.pop()!;
      expect(validateCommandMessage(command), 'schema').toBe(true);
      expect(command).toMatchObject({ type: 'logs.read', payload: {} });
      return command.commandId;
    };

    // Not the answer to a request of this device: not kept.
    await report(randomUUID(), [entry('connected')]);
    await settle();
    expect((await logs().expect(200)).body.snapshot).toBeNull();

    // A failed read leaves no snapshot and says why.
    const failed = (await read().expect(202)).body as ActivityRef;
    const older = await nextCommand();
    await read().expect(409); // one command at a time
    await agent.answer(older, {
      state: 'failed',
      error: { code: 'apply', message: 'journalctl: tempo scaduto (5 s)' },
    });
    await vi.waitFor(async () =>
      expect(await target(failed.activityId)).toMatchObject({
        state: 'failed',
      }),
    );
    expect((await logs().expect(200)).body).toMatchObject({
      snapshot: null,
      request: { state: 'failed', error: 'journalctl: tempo scaduto (5 s)' },
    });

    const { activityId } = (await read(admin).expect(202)).body as ActivityRef;
    const latest = await nextCommand();
    await agent.answer(latest, { state: 'accepted' });
    await report(latest, [entry('command 1: succeeded'), entry('connected')], {
      truncated: true,
      omitted: 3,
    });
    await agent.answer(latest, { state: 'succeeded' });
    await vi.waitFor(async () =>
      expect(await target(activityId)).toMatchObject({ state: 'succeeded' }),
    );
    const current = (await logs().expect(200)).body;
    expect(current).toMatchObject({
      snapshot: {
        truncated: true,
        omitted: 3,
        entries: [entry('command 1: succeeded'), entry('connected')],
      },
      request: { state: 'succeeded', error: null },
    });

    // A late answer to the older request, an invalid entry and one over the budget change nothing.
    await report(older, [entry('stale')]);
    await report(latest, [
      { ...entry('x'), _CMDLINE: '/usr/bin/thinme-agent' },
    ]);
    await report(latest, Array(100).fill(entry('x'.repeat(500))));
    await settle();
    expect((await logs().expect(200)).body).toEqual(current);
    // Console events say what changed, never the content.
    subscription.unsubscribe();
    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toMatch(/succeeded|connected|stale/);

    // Offline: the snapshot stays and nothing is queued.
    await disconnect(agent, second.deviceId);
    expect((await read().expect(409)).body.message).toMatch(/online/);
    expect((await logs(admin).expect(200)).body).toEqual(current);
  });

  it('extends the snapshot of a follow with its new events only, within the limits', async () => {
    const { desiredRevision } = await device(second.deviceId);
    const agent = await connectAgent(second, {
      capabilities: ['logs_read', 'logs_follow'],
      adopted: true,
      appliedRevision: desiredRevision,
    });
    const post = (path: string, cookie = technician) =>
      http()
        .post(`/api/devices/${second.deviceId}/${path}`)
        .set('Cookie', cookie);
    const logs = async () =>
      (
        await http()
          .get(`/api/devices/${second.deviceId}/logs`)
          .set('Cookie', technician)
          .expect(200)
      ).body as DeviceLogsSummary;
    const entry = (message: string) => ({
      time: '2026-12-06T10:00:01Z',
      source: 'thinme-agent',
      message,
    });
    const report = (commandId: string, entries: object[], follow = true) =>
      agent.client.publishAsync(
        topic(second.deviceId, 'status'),
        envelope('status.logs', {
          payload: { commandId, entries, truncated: false, omitted: 1, follow },
        }),
        { qos: 1 },
      );
    const run = async (path: string) => {
      const { activityId } = (await post(path).expect(202)).body as ActivityRef;
      await vi.waitFor(() => expect(agent.commands).toHaveLength(1));
      const command = agent.commands.pop()!;
      expect(validateCommandMessage(command), 'schema').toBe(true);
      await report(command.commandId, [entry('connected')], false);
      await agent.answer(command.commandId, { state: 'succeeded' });
      await vi.waitFor(async () =>
        expect(await target(activityId)).toMatchObject({ state: 'succeeded' }),
      );
      return command;
    };

    const viewer = await login(app, 'viewer@example.test', password);
    await post('logs-follow', viewer).expect(403);
    const read = await run('logs-read');
    const follow = await run('logs-follow');
    expect(follow.type).toBe('logs.follow');
    const started = await logs();
    expect(started.request).toMatchObject({
      follow: true,
      followUntil: expect.any(String),
    });
    expect(
      Date.parse(started.request!.followUntil!) -
        Date.parse(started.request!.createdAt),
    ).toBe(5 * 60_000);

    // New events go on top; a follow batch for another request changes nothing.
    await report(read.commandId, [entry('stale')]);
    await report(follow.commandId, [entry('rdp: connected')]);
    await vi.waitFor(async () =>
      expect((await logs()).snapshot?.entries).toEqual([
        entry('rdp: connected'),
        entry('connected'),
      ]),
    );
    expect((await logs()).snapshot).toMatchObject({
      omitted: 2,
      truncated: false,
    });
    // Over 100 events, the oldest leave.
    await report(
      follow.commandId,
      Array.from({ length: 100 }, (_, i) => entry(`desktop: updated ${i}`)),
    );
    await vi.waitFor(async () =>
      expect((await logs()).snapshot?.truncated).toBe(true),
    );
    const trimmed = (await logs()).snapshot!.entries;
    expect(trimmed).toHaveLength(100);
    expect(trimmed[0]).toEqual(entry('desktop: updated 0'));

    // A newer request replaces the follow's snapshot: its late events are dropped.
    await run('logs-read');
    await report(follow.commandId, [entry('late')]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await logs()).snapshot?.entries).toEqual([entry('connected')]);
    expect((await logs()).request).toMatchObject({
      follow: false,
      followUntil: null,
    });
  });

  it('takes a device in charge without commands, and moves it without preparing it', async () => {
    // The root has a profile: adopting must not apply it, prepare the device or send it anything.
    await save(
      `groups/${ROOT_GROUP_ID}`,
      { policyMode: 'ASSIGN', profileId },
      204,
    );
    await send('post', 'groups', {
      name: 'Senza profilo 96',
      parentId: ROOT_GROUP_ID,
    }).expect(204);
    const { id: bare } = await prisma.group.findFirstOrThrow({
      where: { name: 'Senza profilo 96' },
    });
    await save(`groups/${bare}`, { policyMode: 'NONE' }, 204);
    const third = await enroll(app, await enrollmentToken(app, admin));
    const { deviceId } = third;

    await setEnrollment(app, technician, deviceId, 'registered').expect(403);
    await setEnrollment(app, admin, deviceId, 'registered').expect(200);
    // A second Adotta, e.g. from another console, changes nothing.
    await setEnrollment(app, admin, deviceId, 'registered').expect(409);
    const adopted = await device(deviceId);
    expect(adopted).toMatchObject({
      enrollment: 'registered',
      groupId: ROOT_GROUP_ID,
      name: `tc-${deviceId.slice(0, 8)}`,
      profile: { id: profileId },
      appliedRevision: 0,
    });
    const agent = await connectAgent(third);

    // Root → group without a profile → root, as the row menu and a drop both do.
    const move = (groupId: string, cookie = admin) =>
      http()
        .post(`/api/devices/${deviceId}/configuration/preview`)
        .set('Cookie', cookie)
        .send({ groupId });
    await move(bare, technician).expect(403);
    await save(`devices/${deviceId}/configuration`, { groupId: bare }, 204);
    expect(await device(deviceId)).toMatchObject({
      groupId: bare,
      profile: null,
      enrollment: 'registered',
    });
    await save(
      `devices/${deviceId}/configuration`,
      { groupId: ROOT_GROUP_ID },
      204,
    );
    expect(await device(deviceId)).toMatchObject({
      groupId: ROOT_GROUP_ID,
      profile: { id: profileId },
      enrollment: 'registered',
      appliedRevision: 0,
    });

    // Nothing reached the device: no device.adopt, no config.apply, no activity.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(agent.commands).toEqual([]);
    expect(await prisma.activityTarget.count({ where: { deviceId } })).toBe(0);
    await setEnrollment(app, admin, deviceId, 'revoked').expect(200);
  });

  it('sends one command to a selection, leaving out who cannot run it, and moves a selection in one change', async () => {
    const token = await enrollmentToken(app, admin);
    const selection = [
      await enroll(app, token),
      await enroll(app, token),
      await enroll(app, token),
    ];
    const ids = selection.map(({ deviceId }) => deviceId);
    const [a, b, c] = ids as [string, string, string];
    for (const id of ids) {
      await setEnrollment(app, admin, id, 'registered').expect(200);
    }
    await prisma.device.updateMany({
      where: { id: { in: ids } },
      data: { enrollment: 'adopted' },
    });
    const hello = async (id: string, capabilities: string[]) => ({
      capabilities,
      adopted: true,
      appliedRevision: (await device(id)).desiredRevision,
    });
    // a can reboot, b only receives configuration, c stays offline.
    const agentA = await connectAgent(
      selection[0]!,
      await hello(a, ['adoption', 'reboot']),
    );
    const agentB = await connectAgent(
      selection[1]!,
      await hello(b, ['adoption']),
    );
    const bulk = (body: object, cookie = technician) =>
      http().post('/api/activities').set('Cookie', cookie).send(body);

    const viewer = await login(app, 'viewer@example.test', password);
    await bulk({ type: 'reboot', deviceIds: [a] }, viewer).expect(403);
    await bulk({ type: 'logs_read', deviceIds: [a] }).expect(400);
    await bulk({ type: 'reboot', deviceIds: [] }).expect(400);
    await bulk({ type: 'reboot', deviceIds: [a, a] }).expect(400);

    const reboot = (await bulk({ type: 'reboot', deviceIds: ids }).expect(202))
      .body as BulkActivityRef;
    expect(reboot.skipped).toEqual([
      { deviceId: b, reason: expect.stringMatching(/agent/) as string },
      { deviceId: c, reason: expect.stringMatching(/online/) as string },
    ]);
    await vi.waitFor(() => expect(agentA.commands).toHaveLength(1));
    expect(agentA.commands[0]).toMatchObject({ type: 'device.reboot' });
    const activity = (await get<ActivitySummary[]>('activities')).find(
      ({ id }) => id === reboot.activityId,
    )!;
    expect(activity.targets.map((t) => t.device.id)).toEqual([a]);
    // Nobody left who can: nothing is created.
    expect(
      (await bulk({ type: 'reboot', deviceIds: [a, c] }).expect(409)).body
        .message,
    ).toMatch(/Nessuno/);

    // Sincronizza: a is busy with its reboot.
    const sync = (
      await bulk({ type: 'config_apply', deviceIds: [a, b] }).expect(202)
    ).body as BulkActivityRef;
    expect(sync.skipped).toEqual([
      { deviceId: a, reason: expect.stringMatching(/in corso/) as string },
    ]);
    await vi.waitFor(() => expect(agentB.commands).toHaveLength(1));
    expect(agentB.commands[0]).toMatchObject({ type: 'config.apply' });
    expect(
      await prisma.auditEvent.count({
        where: {
          action: { in: ['device.reboot', 'device.sync'] },
          targetId: { in: ids },
        },
      }),
    ).toBe(2);

    // Sposta: one preview and one save for the whole selection, or nothing.
    await send('post', 'groups', {
      name: 'Selezione 64',
      parentId: ROOT_GROUP_ID,
    }).expect(204);
    const { id: group } = await prisma.group.findFirstOrThrow({
      where: { name: 'Selezione 64' },
    });
    await http()
      .post(`/api/groups/${group}/devices/preview`)
      .set('Cookie', technician)
      .send({ deviceIds: ids })
      .expect(403);
    await save(
      `groups/${group}/devices`,
      { deviceIds: [a, randomUUID()] },
      409,
    );
    expect((await device(a)).groupId).toBe(ROOT_GROUP_ID);
    await save(`groups/${group}/devices`, { deviceIds: ids }, 204);
    for (const id of ids) expect((await device(id)).groupId).toBe(group);
    expect(
      await prisma.auditEvent.count({
        where: { action: 'device.configure', targetId: { in: ids } },
      }),
    ).toBe(3);

    for (const id of ids) {
      await setEnrollment(app, admin, id, 'revoked').expect(200);
    }
  });

  it('renames, moves, customises and removes only in the states that allow it (#101)', async () => {
    const token = await enrollmentToken(app, admin);
    const [ready, twin, preparing, waiting] = [
      await enroll(app, token),
      await enroll(app, token),
      await enroll(app, token),
      await enroll(app, token),
    ];
    for (const { deviceId } of [ready, twin, preparing]) {
      await setEnrollment(app, admin, deviceId, 'registered').expect(200);
    }
    await prisma.device.update({
      where: { id: preparing.deviceId },
      data: { enrollment: 'adopting' },
    });
    await send('post', 'groups', {
      name: 'Gruppo 101',
      parentId: ROOT_GROUP_ID,
    }).expect(204);
    const { id: group } = await prisma.group.findFirstOrThrow({
      where: { name: 'Gruppo 101' },
    });
    const rename = (id: string, name: unknown, cookie = admin) =>
      http()
        .patch(`/api/devices/${id}/name`)
        .set('Cookie', cookie)
        .send({ name });
    const stored = (id: string) =>
      prisma.device.findUniqueOrThrow({ where: { id } });

    // Rinomina: only the name shown in ThinMe, also online; trimmed, not unique, nothing sent, audited once.
    const agent = await connectAgent(ready);
    const before = await stored(ready.deviceId);
    await rename(ready.deviceId, 'Cassa 1', technician).expect(403);
    await rename(ready.deviceId, '   ').expect(400);
    await rename(ready.deviceId, 'x'.repeat(101)).expect(400);
    expect(
      (await rename(ready.deviceId, '  Cassa 1 ').expect(200)).body,
    ).toMatchObject({ name: 'Cassa 1', hostname: before.hostname });
    await rename(ready.deviceId, 'Cassa 1').expect(200);
    await rename(twin.deviceId, 'Cassa 1').expect(200);
    const after = await stored(ready.deviceId);
    expect(after).toMatchObject({
      hostname: before.hostname,
      groupId: before.groupId,
      desiredRevision: before.desiredRevision,
      overrides: before.overrides,
    });
    expect(
      await prisma.auditEvent.count({
        where: { action: 'device.rename', targetId: ready.deviceId },
      }),
    ).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(agent.commands).toEqual([]);

    // A request or a device being prepared: no rename, move or override, also through the API.
    for (const { deviceId } of [waiting, preparing]) {
      await rename(deviceId, 'Altro').expect(409);
      await save(`devices/${deviceId}/configuration`, { groupId: group }, 409);
      await save(`devices/${deviceId}/configuration`, { overrides: {} }, 409);
    }
    // Sposta of a selection: all or nothing.
    await save(
      `groups/${group}/devices`,
      { deviceIds: [ready.deviceId, preparing.deviceId] },
      409,
    );
    expect((await stored(ready.deviceId)).groupId).toBe(ROOT_GROUP_ID);

    // Rimuovi waits for the preparation's outcome; revoking it stays possible, then it is history only.
    await setEnrollment(app, admin, preparing.deviceId, 'removed').expect(409);
    await setEnrollment(app, admin, preparing.deviceId, 'revoked').expect(200);
    await rename(preparing.deviceId, 'Altro').expect(409);
    await setEnrollment(app, admin, preparing.deviceId, 'removed').expect(200);
    await rename(preparing.deviceId, 'Altro').expect(409);
    // An online device is removed too: disconnected, its record and name kept.
    await setEnrollment(app, admin, ready.deviceId, 'removed').expect(200);
    await vi.waitFor(() => expect(agent.client.connected).toBe(false));
    expect(await stored(ready.deviceId)).toMatchObject({
      enrollment: 'removed',
      name: 'Cassa 1',
    });
    await setEnrollment(app, admin, twin.deviceId, 'revoked').expect(200);
    await setEnrollment(app, admin, waiting.deviceId, 'rejected').expect(200);
  });
});
