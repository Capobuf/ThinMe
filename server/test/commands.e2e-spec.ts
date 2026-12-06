import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import mqtt, { type MqttClient } from 'mqtt';
import request from 'supertest';
import { ActivitiesService } from '../src/activities/activities.service.js';
import type { ActivityRef } from '../src/activities/activities.types.js';
import { dynsec } from '../src/dynsec.js';
import { MqttService } from '../src/mqtt.service.js';
import { PrismaService } from '../src/prisma.service.js';
import type { CommandMessage, KnownCommand } from '../src/protocol.js';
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
          agentVersion: '0.11.0',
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
});
