import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import mqtt, { type MqttClient } from 'mqtt';
import request from 'supertest';
import { ActivitiesService } from '../src/activities/activities.service.js';
import type {
  ActivityRef,
  BulkActivityRef,
} from '../src/activities/activities.types.js';
import { dynsec } from '../src/dynsec.js';
import { MqttService } from '../src/mqtt.service.js';
import { PrismaService } from '../src/prisma.service.js';
import {
  type CommandMessage,
  type KnownCommand,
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
  commands: CommandMessage[];
  /** What the agent answers to a command.query, by commandId; unknown otherwise. */
  known: Map<string, Omit<KnownCommand, 'commandId'>>;
  answer: (commandId: string, payload: object) => Promise<unknown>;
}

/**
 * Command lifecycle (#75, SPEC 12.6) with the real broker and database: the server's persistent session, the PUBACK
 * of a result only once saved, result.ack, command.query and agents without them.
 */
describe('command results across restarts', () => {
  const password = 'correct horse battery staple';
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let token: string;
  const agents: Agent[] = [];
  const devices: string[] = [];

  const state = async (id: string) =>
    (await prisma.activityTarget.findUniqueOrThrow({ where: { id } })).state;
  const connected = () =>
    vi.waitFor(() => expect(app.get(MqttService).connected).toBe(true));

  /** An adopted device whose agent is connected: with `capabilities` of an agent of this version or an older one. */
  const connectAgent = async (
    capabilities = ['inventory_refresh', 'command_query'],
    agentVersion = '0.11.0',
  ): Promise<{ agent: Agent; deviceId: string }> => {
    const { deviceId, password }: DeviceCredentials = await enroll(app, token);
    devices.push(deviceId);
    await setEnrollment(app, admin, deviceId, 'registered').expect(200);
    await prisma.device.update({
      where: { id: deviceId },
      data: { enrollment: 'adopted' },
    });
    const client = await mqtt.connectAsync(process.env.MQTT_URL!, {
      protocolVersion: 5,
      clientId: deviceId,
      username: deviceId,
      password,
      reconnectPeriod: 0,
    });
    const agent: Agent = {
      client,
      commands: [],
      known: new Map(),
      answer: (commandId, payload) =>
        client.publishAsync(
          topic(deviceId, 'result'),
          envelope('command.result', { commandId, payload }),
          { qos: 1 },
        ),
    };
    client.on('message', (_, payload) => {
      const command = JSON.parse(payload.toString()) as CommandMessage;
      agent.commands.push(command);
      if (command.type !== 'command.query') return;
      void client.publishAsync(
        topic(deviceId, 'result'),
        envelope('command.status', {
          commandId: command.commandId,
          payload: {
            bootId: randomUUID(),
            commands: command.payload.commandIds.map((commandId) => ({
              commandId,
              ...(agent.known.get(commandId) ?? { state: 'unknown' }),
            })),
          },
        }),
        { qos: 1 },
      );
    });
    await client.subscribeAsync(topic(deviceId, 'command'), { qos: 1 });
    await client.publishAsync(
      topic(deviceId, 'status'),
      envelope('status.hello', {
        payload: {
          agentVersion,
          bootId: randomUUID(),
          sessionId: randomUUID(),
          hostname: 'tc',
          osName: 'Ubuntu 26.04 LTS',
          addresses: [],
          capabilities,
        },
      }),
      { qos: 1 },
    );
    await vi.waitFor(async () =>
      expect(
        (await prisma.device.findUniqueOrThrow({ where: { id: deviceId } }))
          .presence,
      ).toBe('online'),
    );
    agents.push(agent);
    return { agent, deviceId };
  };

  /** Aggiorna inventario: the agent receives it and accepts it. */
  const accepted = async ({
    agent,
    deviceId,
  }: {
    agent: Agent;
    deviceId: string;
  }) => {
    const { activityId } = (
      await request(app.getHttpServer())
        .post(`/api/devices/${deviceId}/inventory-refresh`)
        .set('Cookie', admin)
        .expect(202)
    ).body as ActivityRef;
    const { id } = await prisma.activityTarget.findFirstOrThrow({
      where: { activityId },
    });
    await vi.waitFor(() =>
      expect(agent.commands.some((c) => c.commandId === id)).toBe(true),
    );
    await agent.answer(id, { state: 'accepted' });
    await vi.waitFor(async () => expect(await state(id)).toBe('accepted'));
    return id;
  };
  const acks = (agent: Agent, commandId: string) =>
    agent.commands.filter(
      (c) => c.type === 'result.ack' && c.commandId === commandId,
    ).length;
  const restart = async () => {
    await app.close();
    app = await startApp();
    prisma = app.get(PrismaService);
    await connected();
  };

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    await prisma.user.deleteMany();
    await createUser(app, 'admin@example.test', password, 'admin');
    admin = await login(app, 'admin@example.test', password);
    await prisma.settings.update({
      where: { id: 1 },
      data: { managerUrl: 'http://192.0.2.1:5173' },
    });
    await connected();
    token = await enrollmentToken(app, admin);
  });

  afterAll(async () => {
    for (const { client } of agents) await client.endAsync(true);
    for (const username of devices) {
      await dynsec(app.get(MqttService).client, {
        command: 'deleteClient',
        username,
      });
    }
    await app.close();
  });

  it('keeps a result published while the server restarts, and confirms it once saved', async () => {
    const device = await connectAgent();
    const id = await accepted(device);
    await app.close();
    // The server is away: the broker keeps the result in its session.
    await device.agent.answer(id, { state: 'succeeded' });
    app = await startApp();
    prisma = app.get(PrismaService);
    await vi.waitFor(async () => expect(await state(id)).toBe('succeeded'));
    await vi.waitFor(() => expect(acks(device.agent, id)).toBe(1));
    // A duplicate changes nothing and is confirmed again.
    await device.agent.answer(id, { state: 'succeeded' });
    await vi.waitFor(() => expect(acks(device.agent, id)).toBe(2));
    expect(await state(id)).toBe('succeeded');
  });

  it('acknowledges a result to the broker only once it is saved', async () => {
    const device = await connectAgent();
    const id = await accepted(device);
    const activities = app.get(ActivitiesService);
    const save = activities.applyResult.bind(activities);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const spy = vi
      .spyOn(activities, 'applyResult')
      // A database outage: no PUBACK, so the broker sends the result again on the session's next connection.
      .mockRejectedValueOnce(new Error('database down'))
      .mockImplementationOnce(async (...args) => {
        await gate;
        return save(...args);
      });
    await device.agent.answer(id, { state: 'succeeded' });
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2), {
      timeout: 15_000,
    });
    expect(await state(id)).toBe('accepted');
    open();
    await vi.waitFor(async () => expect(await state(id)).toBe('succeeded'));
    await vi.waitFor(() => expect(acks(device.agent, id)).toBe(1));
    spy.mockRestore();
  }, 30_000);

  it('asks the agents for answers the broker did not keep, without running anything again', async () => {
    const done = await connectAgent();
    const lost = await connectAgent();
    const finished = await accepted(done);
    const forgotten = await accepted(lost);
    // A new session: what the agents publish now is lost, as after a session expiry.
    const clientId = process.env.MQTT_CLIENT_ID;
    // Unique: a session left by an earlier run (it lasts an hour) would hold this run's results.
    process.env.MQTT_CLIENT_ID = `${clientId}-${randomUUID()}`;
    try {
      await app.close();
      await done.agent.answer(finished, { state: 'succeeded' });
      done.agent.known.set(finished, { state: 'succeeded' });
      app = await startApp();
      prisma = app.get(PrismaService);
      await vi.waitFor(async () =>
        expect(await state(finished)).toBe('succeeded'),
      );
      await vi.waitFor(() => expect(acks(done.agent, finished)).toBe(1));
      // No record on the agent: closed as unconfirmed, and a late result from the agent still wins.
      await vi.waitFor(async () =>
        expect(await state(forgotten)).toBe('unconfirmed'),
      );
      const target = await prisma.activityTarget.findUniqueOrThrow({
        where: { id: forgotten },
      });
      expect(target.error).toMatch(/non confermabile/);
      await lost.agent.answer(forgotten, { state: 'succeeded' });
      await vi.waitFor(async () =>
        expect(await state(forgotten)).toBe('succeeded'),
      );
      for (const agent of [done.agent, lost.agent]) {
        expect(
          agent.commands.filter(
            (c) => c.type !== 'command.query' && c.type !== 'result.ack',
          ),
        ).toHaveLength(1);
      }
    } finally {
      await app.close();
      process.env.MQTT_CLIENT_ID = clientId;
      app = await startApp();
      prisma = app.get(PrismaService);
      await connected();
    }
  }, 30_000);

  it('sends neither confirmations nor queries to an agent that does not know them', async () => {
    const old = await connectAgent(['inventory_refresh']);
    const id = await accepted(old);
    await restart();
    await old.agent.answer(id, { state: 'succeeded' });
    await vi.waitFor(async () => expect(await state(id)).toBe('succeeded'));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(old.agent.commands.map((c) => c.type)).toEqual([
      'inventory.refresh',
    ]);
  });

  describe('lanes (protocol/v1/lanes.json)', () => {
    const ALL = [
      'inventory_refresh',
      'command_query',
      'reboot',
      'logs_read',
      'logs_follow',
      'assist',
    ];
    const post = (path: string) =>
      request(app.getHttpServer()).post(`/api/${path}`).set('Cookie', admin);
    /** The command of an activity, once the agent received it: it answers accepted, so it stays open. */
    const started = async (agent: Agent, activityId: string) => {
      const { id } = await prisma.activityTarget.findFirstOrThrow({
        where: { activityId },
      });
      await vi.waitFor(() =>
        expect(agent.commands.some((c) => c.commandId === id)).toBe(true),
      );
      await agent.answer(id, { state: 'accepted' });
      await vi.waitFor(async () => expect(await state(id)).toBe('accepted'));
      return id;
    };
    const activity = (res: request.Response) =>
      (res.body as ActivityRef).activityId;

    it('reads logs during a configuration, and starts nothing beside a reboot', async () => {
      const { agent, deviceId } = await connectAgent(ALL);
      const config = activity(
        await post(`devices/${deviceId}/sync`).expect(202),
      );
      const configId = await started(agent, config);
      const logs = activity(
        await post(`devices/${deviceId}/logs-read`).expect(202),
      );
      const logsId = await started(agent, logs);
      // Same lane: one at a time, and the 409 names the command in the way.
      let res = await post(`devices/${deviceId}/sync`).expect(409);
      expect(res.body).toMatchObject({
        message: expect.stringMatching(
          /^L’applicazione della configurazione è già in corso/,
        ),
        activityId: config,
      });
      res = await post(`devices/${deviceId}/inventory-refresh`).expect(409);
      expect(res.body).toMatchObject({ activityId: logs });
      // Exclusive: waits for both.
      await post(`devices/${deviceId}/reboot`).expect(409);
      await agent.answer(configId, { state: 'succeeded' });
      await vi.waitFor(async () =>
        expect(await state(configId)).toBe('succeeded'),
      );
      res = await post(`devices/${deviceId}/reboot`).expect(409);
      expect(res.body).toMatchObject({
        message: expect.stringMatching(/^La lettura dei log è già in corso/),
      });
      await agent.answer(logsId, { state: 'succeeded' });
      await vi.waitFor(async () =>
        expect(await state(logsId)).toBe('succeeded'),
      );
      const reboot = activity(
        await post(`devices/${deviceId}/reboot`).expect(202),
      );
      await started(agent, reboot);
      res = await post(`devices/${deviceId}/logs-read`).expect(409);
      expect(res.body).toMatchObject({
        message: expect.stringMatching(/^Il riavvio è già in corso/),
        activityId: reboot,
      });
      await post(`devices/${deviceId}/sync`).expect(409);
    });

    it('opens and closes an assistance beside an inventory', async () => {
      const { agent, deviceId } = await connectAgent(ALL);
      await prisma.device.update({
        where: { id: deviceId },
        data: { desiredConfig: { 'assist.mode': 'control' } },
      });
      const inventory = activity(
        await post(`devices/${deviceId}/inventory-refresh`).expect(202),
      );
      await started(agent, inventory);
      const open = activity(
        await post(`devices/${deviceId}/assist`).expect(202),
      );
      const openId = await started(agent, open);
      await agent.answer(openId, { state: 'succeeded' });
      await vi.waitFor(async () =>
        expect(await state(openId)).toBe('succeeded'),
      );
      // The inventory still holds the diagnostic lane.
      await post(`devices/${deviceId}/logs-follow`).expect(409);
      // Termina: access ends at once, the close goes out beside the open diagnostic command.
      await post(`devices/${deviceId}/assist/close`).expect(204);
      await vi.waitFor(() =>
        expect(agent.commands.some((c) => c.type === 'assist.close')).toBe(
          true,
        ),
      );
    });

    it('lets one of two simultaneous conflicting requests through', async () => {
      const { deviceId } = await connectAgent(ALL);
      const statuses = async (...paths: string[]) =>
        (await Promise.all(paths.map((path) => post(path))))
          .map((res) => res.status)
          .sort((a, b) => a - b);
      expect(
        await statuses(`devices/${deviceId}/sync`, `devices/${deviceId}/sync`),
      ).toEqual([202, 409]);
      const other = await connectAgent(ALL);
      expect(
        await statuses(
          `devices/${other.deviceId}/reboot`,
          `devices/${other.deviceId}/logs-read`,
        ),
      ).toEqual([202, 409]);
    });

    it('leaves out only the devices a bulk command conflicts with', async () => {
      const busy = await connectAgent(ALL);
      const free = await connectAgent(ALL);
      await started(
        busy.agent,
        activity(await post(`devices/${busy.deviceId}/sync`).expect(202)),
      );
      const ids = [busy.deviceId, free.deviceId];
      let res = await post('activities')
        .send({ type: 'reboot', deviceIds: ids })
        .expect(202);
      expect((res.body as BulkActivityRef).skipped).toEqual([
        {
          deviceId: busy.deviceId,
          reason: expect.stringMatching(/configurazione è già in corso/),
        },
      ]);
      res = await post('activities')
        .send({ type: 'inventory_refresh', deviceIds: [busy.deviceId] })
        .expect(202);
      expect((res.body as BulkActivityRef).skipped).toEqual([]);
    });

    it('pushes a configuration beside a diagnostic command, not beside a reboot', async () => {
      const { agent, deviceId } = await connectAgent(ALL);
      await started(
        agent,
        activity(await post(`devices/${deviceId}/logs-read`).expect(202)),
      );
      const pushes = () =>
        prisma.activityTarget.count({
          where: { deviceId, activity: { type: 'config_apply' } },
        });
      await prisma.device.update({
        where: { id: deviceId },
        data: { desiredRevision: { increment: 1 } },
      });
      await app.get(ActivitiesService).realign(null, [deviceId]);
      expect(await pushes()).toBe(1);
      const other = await connectAgent(ALL);
      await started(
        other.agent,
        activity(await post(`devices/${other.deviceId}/reboot`).expect(202)),
      );
      await prisma.device.update({
        where: { id: other.deviceId },
        data: { desiredRevision: { increment: 1 } },
      });
      await app.get(ActivitiesService).realign(null, [other.deviceId]);
      expect(
        await prisma.activityTarget.count({
          where: {
            deviceId: other.deviceId,
            activity: { type: 'config_apply' },
          },
        }),
      ).toBe(0);
    });
  });
  /** Aggiorna agent (#50): the package the manager serves, the checks before sending and the verified outcome. */
  describe('agent update', () => {
    const CAPABLE = ['command_query', 'inventory_refresh', 'agent_update'];
    const dir = process.env.AGENT_DIST_DIR!;
    const deb = randomBytes(1024);
    const sha256 = createHash('sha256').update(deb).digest('hex');
    const serve = async (version: string, sum = sha256) => {
      await writeFile(join(dir, 'thinme-agent.deb'), deb);
      await writeFile(
        join(dir, 'thinme-agent.json'),
        JSON.stringify({ version, sha256: sum }),
      );
    };
    const post = (path: string, cookie = admin) =>
      request(app.getHttpServer()).post(`/api/${path}`).set('Cookie', cookie);
    /** A new hello of the device, as a restarted agent of `version` sends it. */
    const hello = (agent: Agent, deviceId: string, agentVersion: string) =>
      agent.client.publishAsync(
        topic(deviceId, 'status'),
        envelope('status.hello', {
          payload: {
            agentVersion,
            bootId: randomUUID(),
            sessionId: randomUUID(),
            hostname: 'tc',
            osName: 'Ubuntu 26.04 LTS',
            addresses: [],
            capabilities: CAPABLE,
          },
        }),
        { qos: 1, retain: true },
      );
    /** Sends Aggiorna agent to one device and returns the command the agent received. */
    const update = async (agent: Agent, deviceId: string) => {
      const { activityId } = (
        await post(`devices/${deviceId}/agent-update`).expect(202)
      ).body as ActivityRef;
      const { id } = await prisma.activityTarget.findFirstOrThrow({
        where: { activityId },
      });
      await vi.waitFor(() =>
        expect(agent.commands.some((c) => c.commandId === id)).toBe(true),
      );
      return agent.commands.find((c) => c.commandId === id)!;
    };

    afterAll(() => rm(join(dir, 'thinme-agent.json'), { force: true }));

    it('offers only a package whose file matches its metadata', async () => {
      await rm(join(dir, 'thinme-agent.json'), { force: true });
      await request(app.getHttpServer())
        .get('/api/agent-package')
        .set('Cookie', admin)
        .expect(404);
      await serve('0.13.0', '0'.repeat(64));
      await request(app.getHttpServer())
        .get('/api/agent-package')
        .set('Cookie', admin)
        .expect(404);
      await serve('0.13.0');
      const res = await request(app.getHttpServer())
        .get('/api/agent-package')
        .set('Cookie', admin)
        .expect(200);
      expect(res.body).toEqual({ version: '0.13.0', sha256 });
    });

    it('sends the package served now and succeeds only from the new version in a new session', async () => {
      await serve('0.13.0');
      const { agent, deviceId } = await connectAgent(CAPABLE, '0.12.0');
      const command = await update(agent, deviceId);
      expect(validateCommandMessage(command)).toBe(true);
      expect(command).toMatchObject({
        type: 'agent.update',
        payload: { version: '0.13.0', sha256 },
      });
      // Exclusive: nothing else starts on the device meanwhile.
      await agent.answer(command.commandId, {
        state: 'running',
        phase: 'install',
      });
      await vi.waitFor(async () =>
        expect(await state(command.commandId)).toBe('running'),
      );
      await post(`devices/${deviceId}/inventory-refresh`).expect(409);
      // A rebuilt package does not change the rollout already sent.
      await serve('0.13.1');
      await hello(agent, deviceId, '0.13.0');
      await vi.waitFor(async () =>
        expect(
          (await prisma.device.findUniqueOrThrow({ where: { id: deviceId } }))
            .agentVersion,
        ).toBe('0.13.0'),
      );
      await agent.answer(command.commandId, { state: 'succeeded' });
      await vi.waitFor(async () =>
        expect(await state(command.commandId)).toBe('succeeded'),
      );
      const device = await request(app.getHttpServer())
        .get(`/api/devices/${deviceId}`)
        .set('Cookie', admin)
        .expect(200);
      expect(device.body.agentUpdate).toEqual({
        state: 'succeeded',
        version: '0.13.0',
        error: null,
      });
    });

    it('fails a success reported by an agent that did not come back with the new version', async () => {
      await serve('0.13.0');
      const { agent, deviceId } = await connectAgent(CAPABLE, '0.12.0');
      const command = await update(agent, deviceId);
      await hello(agent, deviceId, '0.12.0');
      await agent.answer(command.commandId, { state: 'succeeded' });
      await vi.waitFor(async () =>
        expect(
          await prisma.activityTarget.findUniqueOrThrow({
            where: { id: command.commandId },
          }),
        ).toMatchObject({
          state: 'failed',
          error: expect.stringMatching(/dichiara la versione 0\.12\.0/),
        }),
      );
    });

    it('leaves out devices already updated, newer, unable to update or in assistance, and is for admins only', async () => {
      await serve('0.13.0');
      const old = await connectAgent(CAPABLE, '0.12.0');
      const current = await connectAgent(CAPABLE, '0.13.0');
      const newer = await connectAgent(CAPABLE, '0.14.0');
      const manual = await connectAgent(undefined, '0.12.0');
      const assisted = await connectAgent(CAPABLE, '0.12.0');
      const { id: operatorId } = await prisma.user.findFirstOrThrow({
        where: { email: 'admin@example.test' },
      });
      const opened = await prisma.activity.create({
        data: {
          type: 'assist_open',
          targets: {
            create: {
              deviceId: assisted.deviceId,
              expiresAt: new Date(),
              state: 'succeeded',
            },
          },
        },
        include: { targets: true },
      });
      await prisma.remoteSession.create({
        data: {
          deviceId: assisted.deviceId,
          operatorId,
          viewOnly: false,
          targetId: opened.targets[0]!.id,
        },
      });
      const deviceIds = [old, current, newer, manual, assisted].map(
        (d) => d.deviceId,
      );
      await createUser(app, 'tech@example.test', password, 'technician');
      const tech = await login(app, 'tech@example.test', password);
      await post('activities', tech)
        .send({ type: 'agent_update', deviceIds })
        .expect(403);
      await post(`devices/${old.deviceId}/agent-update`, tech).expect(403);
      const res = await post('activities')
        .send({ type: 'agent_update', deviceIds })
        .expect(202);
      const reason = (id: string) =>
        (res.body as BulkActivityRef).skipped.find((s) => s.deviceId === id)
          ?.reason;
      expect(reason(old.deviceId)).toBeUndefined();
      expect(reason(current.deviceId)).toMatch(/già alla versione 0\.13\.0/);
      expect(reason(newer.deviceId)).toMatch(/downgrade/);
      expect(reason(manual.deviceId)).toMatch(/comando di installazione/);
      expect(reason(assisted.deviceId)).toMatch(/Assistenza remota in corso/);
      await rm(join(dir, 'thinme-agent.json'));
      await post('activities')
        .send({ type: 'agent_update', deviceIds: [old.deviceId] })
        .expect(409);
    });
  });
});
