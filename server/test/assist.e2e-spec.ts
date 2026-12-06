import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { createServer, type Server as NetServer, type Socket } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import mqtt, { type MqttClient } from 'mqtt';
import request from 'supertest';
import { WebSocket } from 'ws';
import { ActivitiesService } from '../src/activities/activities.service.js';
import { AUTH, type Auth } from '../src/auth/auth.js';
import { DEFAULT_CONFIG } from '../src/config/config-schema.js';
import type { Preview, ProfileSummary } from '../src/config/config.types.js';
import { ROOT_GROUP_ID } from '../src/config/tree.js';
import {
  encodeInstruction,
  parseInstruction,
} from '../src/devices/assist-tunnel.js';
import type { DeviceSummary } from '../src/devices/devices.types.js';
import { dynsec } from '../src/dynsec.js';
import { MqttService } from '../src/mqtt.service.js';
import { PrismaService } from '../src/prisma.service.js';
import type { CommandMessage } from '../src/protocol.js';
import {
  createUser,
  type DeviceCredentials,
  enroll,
  enrollmentToken,
  login,
  sameOrigin,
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
/** What guacd 1.6.0 asks for RDP, in part: the tunnel answers each name, in order. */
const RDP_ARGS = [
  'VERSION_1_5_0',
  'hostname',
  'port',
  'username',
  'password',
  'security',
  'ignore-cert',
  'disable-copy',
  'disable-paste',
  'disable-audio',
  'read-only',
  'drive-path',
];

it('parses and encodes Guacamole instructions by code point', () => {
  const instruction = encodeInstruction('error', 'Sessione chiusa 😀', '523');
  expect(instruction).toBe('5.error,17.Sessione chiusa 😀,3.523;');
  expect(parseInstruction(`${instruction}4.sync`)).toEqual({
    elements: ['error', 'Sessione chiusa 😀', '523'],
    length: instruction.length,
  });
  expect(parseInstruction('5.err')).toBeNull();
  expect(parseInstruction('5.error')).toBeNull();
  expect(parseInstruction('0.,4.ping,3.123;')?.elements).toEqual([
    '',
    'ping',
    '123',
  ]);
  for (const invalid of ['x.error;', '.;', '2.abc;', '3.abc!']) {
    expect(() => parseInstruction(invalid), invalid).toThrow();
  }
});

describe('remote assistance viewer tunnel', () => {
  const password = 'correct horse battery staple';
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;
  let operator: string;
  let other: string;
  let viewer: string;
  let device: DeviceCredentials;
  let agent: MqttClient;
  const commands: CommandMessage[] = [];
  /** An opening the agent does not answer yet. */
  let held: CommandMessage | undefined;
  let holdOpen = false;
  let failClose = false;
  let guacd: NetServer;
  /** What the browser-side tunnel made guacd receive, per connection. */
  const guacdConnections: { socket: Socket; received: string }[] = [];

  const http = () => request(app.getHttpServer() as Server);
  const summary = async () =>
    (
      await http()
        .get(`/api/devices/${device.deviceId}`)
        .set('Cookie', admin)
        .expect(200)
    ).body as DeviceSummary;
  const session = () =>
    prisma.remoteSession.findFirstOrThrow({
      where: { deviceId: device.deviceId },
      orderBy: { createdAt: 'desc' },
    });
  const commandsOf = (type: string) => commands.filter((c) => c.type === type);
  const answer = (commandId: string, payload: object) =>
    agent.publishAsync(
      topic(device.deviceId, 'result'),
      envelope('command.result', { commandId, payload }),
      { qos: 1 },
    );
  const hello = () =>
    agent.publishAsync(
      topic(device.deviceId, 'status'),
      envelope('status.hello', {
        payload: {
          agentVersion: '0.5.0',
          bootId: '2b8f0a35-91b5-4d5e-9d0c-6f1f8f3b2a10',
          sessionId: randomUUID(),
          hostname: 'tc',
          osName: 'Ubuntu 26.04 LTS',
          addresses: ['2001:db8::10', '192.0.2.10'],
          capabilities: ['assist'],
          appliedRevision: 0,
        },
      }),
      { qos: 1 },
    );
  const connectAgent = async () => {
    agent = await mqtt.connectAsync(process.env.MQTT_URL!, {
      protocolVersion: 5,
      clientId: device.deviceId,
      username: device.deviceId,
      password: device.password,
      reconnectPeriod: 0,
      will: {
        topic: topic(device.deviceId, 'status'),
        payload: Buffer.from(
          envelope('status.offline', { payload: { sessionId: randomUUID() } }),
        ),
        qos: 1,
      },
    });
    agent.on('message', (_, payload) => {
      const command = JSON.parse(payload.toString()) as CommandMessage;
      commands.push(command);
      if (holdOpen && command.type === 'assist.open') held = command;
      else if (failClose && command.type === 'assist.close') {
        void answer(command.commandId, {
          state: 'failed',
          phase: 'apply',
          error: { code: 'apply', message: 'grdctl: errore di prova' },
        });
      }
      // The agent's part (#35) succeeds: GRD opens and closes.
      else void answer(command.commandId, { state: 'succeeded' });
    });
    await agent.subscribeAsync(topic(device.deviceId, 'command'), { qos: 1 });
    await hello();
    await vi.waitFor(async () =>
      expect((await summary()).presence).toBe('online'),
    );
  };
  /** Opens an assistance as `cookie` and waits for the agent's success. */
  const open = async (cookie = operator) => {
    // A configuration push after a hello may still be running: one command at a time.
    await vi.waitFor(async () =>
      expect(
        (
          await http()
            .post(`/api/devices/${device.deviceId}/assist`)
            .set('Cookie', cookie)
        ).status,
      ).toBe(202),
    );
    await vi.waitFor(async () =>
      expect((await summary()).assist.session?.state).toBe('active'),
    );
  };
  /** The browser side of guacamole-common-js's WebSocket tunnel. */
  const tunnel = (
    cookie: string,
    { origin = true, query = 'width=1280&height=800&dpi=96' } = {},
  ) => {
    const { port } = (app.getHttpServer() as Server).address() as {
      port: number;
    };
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/api/devices/${device.deviceId}/assist/tunnel?${query}`,
      'guacamole',
      { headers: { Cookie: cookie, ...(origin ? sameOrigin(app) : {}) } },
    );
    const received: string[] = [];
    ws.on('message', (data: Buffer) => received.push(data.toString('utf8')));
    const closed = new Promise<void>((resolve) => ws.on('close', resolve));
    return { ws, received, closed };
  };
  const refused = (cookie: string, options = {}) =>
    new Promise<number>((resolve) =>
      tunnel(cookie, options).ws.on('unexpected-response', (_, response) =>
        resolve(response.statusCode!),
      ),
    );
  /** A connected viewer: guacd got the handshake and the browser the tunnel's id. */
  const connectViewer = async (cookie = operator) => {
    const before = guacdConnections.length;
    const t = tunnel(cookie);
    await vi.waitFor(() => expect(t.received.join('')).toContain('0.,4.$abc;'));
    return { ...t, guacd: guacdConnections[before]! };
  };
  /** The parameters guacd got with `connect`, by name. */
  const connectArgs = (received: string) => {
    const [, ...values] = parseInstruction(
      received.slice(received.indexOf('7.connect,')),
    )!.elements;
    return Object.fromEntries(RDP_ARGS.map((name, i) => [name, values[i]]));
  };
  const ended = async (
    t: { received: string[]; closed: Promise<void> },
    message: RegExp,
  ) => {
    await t.closed;
    expect(t.received.join('')).toMatch(message);
  };

  beforeAll(async () => {
    guacd = createServer((socket) => {
      const connection = { socket, received: '' };
      guacdConnections.push(connection);
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => {
        connection.received += chunk;
        if (chunk.startsWith('6.select,3.rdp;')) {
          socket.write(encodeInstruction('args', ...RDP_ARGS));
        }
        if (chunk.includes('7.connect,')) {
          socket.write('5.ready,4.$abc;4.sync,3.123;');
        }
      });
      socket.on('error', () => undefined);
    });
    await new Promise<void>((resolve) =>
      guacd.listen(Number(process.env.GUACD_PORT), '127.0.0.1', resolve),
    );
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
    await createUser(app, 'op@example.test', password, 'technician');
    await createUser(app, 'other@example.test', password, 'technician');
    await createUser(app, 'viewer@example.test', password, 'viewer');
    admin = await login(app, 'admin@example.test', password);
    operator = await login(app, 'op@example.test', password);
    other = await login(app, 'other@example.test', password);
    viewer = await login(app, 'viewer@example.test', password);
    await vi.waitFor(() => expect(app.get(MqttService).connected).toBe(true));
    const created = await http()
      .post('/api/profiles')
      .set('Cookie', admin)
      .send({
        name: 'P-Assistenza',
        config: { ...DEFAULT_CONFIG, 'assist.mode': 'control' },
        adminPassword: 'admin password 2026',
      })
      .expect(201);
    const body = {
      policyMode: 'ASSIGN',
      profileId: (created.body as ProfileSummary).id,
    };
    const preview = await http()
      .post(`/api/groups/${ROOT_GROUP_ID}/preview`)
      .set('Cookie', admin)
      .send(body)
      .expect(200);
    await http()
      .patch(`/api/groups/${ROOT_GROUP_ID}`)
      .set('Cookie', admin)
      .send({ ...body, revision: (preview.body as Preview).revision })
      .expect(204);
    device = await enroll(app, await enrollmentToken(app, admin));
    await setEnrollment(app, admin, device.deviceId, 'registered').expect(200);
    // Adopted as in the adoption tests; here only the assistance matters.
    await prisma.device.update({
      where: { id: device.deviceId },
      data: { enrollment: 'adopted' },
    });
    await connectAgent();
  });

  afterAll(async () => {
    await prisma.group.update({
      where: { id: ROOT_GROUP_ID },
      data: { policyMode: 'NONE', profileId: null },
    });
    await prisma.profile.deleteMany();
    await agent.endAsync();
    await dynsec(app.get(MqttService).client, {
      command: 'deleteClient',
      username: device.deviceId,
    });
    await app.close();
    await new Promise((resolve) => guacd.close(resolve));
  });

  it('admits only the operator of an active session, and only the server knows the credential', async () => {
    expect(await refused('')).toBe(401);
    expect(await refused(operator, { origin: false })).toBe(403);
    expect(await refused(viewer)).toBe(403);
    expect(await refused(operator, { query: 'width=1280' })).toBe(400);
    const none = tunnel(operator);
    // Codes the viewer shows as they are (0x204, 0x206): guacd's own codes it translates.
    await ended(none, /Nessuna sessione di assistenza aperta[^;]*,3\.516;/);

    await open();
    expect((await summary()).assist).toMatchObject({
      mode: 'control',
      session: { operator: { name: 'op@example.test' }, viewOnly: false },
    });
    const stranger = tunnel(other);
    await ended(stranger, /altro operatore/);
    const { password: secret } = await session();

    const first = await connectViewer();
    const handshake = first.guacd.received;
    expect(connectArgs(handshake)).toEqual({
      VERSION_1_5_0: 'VERSION_1_5_0',
      hostname: '192.0.2.10',
      port: '3389',
      username: 'thinme',
      password: secret,
      security: 'nla',
      'ignore-cert': 'true',
      'disable-copy': 'true',
      'disable-paste': 'true',
      'disable-audio': 'true',
      'read-only': '',
      'drive-path': '',
    });
    expect(handshake).toContain('4.size,4.1280,3.800,2.96;');
    // Pings are the tunnel's; input goes to guacd.
    first.ws.send('0.,4.ping,3.123;');
    first.ws.send('5.mouse,2.10,2.20,1.1;');
    await vi.waitFor(() =>
      expect(first.guacd.received).toContain('5.mouse,2.10,2.20,1.1;'),
    );
    expect(first.guacd.received).not.toContain('ping');
    await vi.waitFor(() =>
      expect(first.received).toContain('0.,4.ping,3.123;'),
    );
    expect(first.received.join('')).toContain('4.sync,3.123;');

    // One viewer per session: a new one (a reload, another window) replaces it.
    const second = await connectViewer();
    await ended(first, /altra finestra/);
    expect((await session()).endReason).toBeNull();
    for (const sent of [...first.received, ...second.received]) {
      expect(sent).not.toContain(secret);
    }
    expect(JSON.stringify(await summary())).not.toContain(secret);

    // Termina: the viewer closes at once and the device stops sharing.
    await http()
      .post(`/api/devices/${device.deviceId}/assist/close`)
      .set('Cookie', operator)
      .expect(204);
    await ended(second, /terminata[^;]*,3\.518;/);
    await vi.waitFor(async () =>
      expect(await session()).toMatchObject({
        endReason: 'closed',
        password: null,
        endedAt: expect.any(Date),
      }),
    );
    expect(commandsOf('assist.close')).toHaveLength(1);
    expect((await summary()).assist.session).toBeNull();
    expect(
      await prisma.auditEvent.count({
        where: { action: 'assist.close', targetId: device.deviceId },
      }),
    ).toBe(1);
  });

  it('ends the access when the console session, the policy, the viewer or the device end it', async () => {
    const closes = () => commandsOf('assist.close').length;
    let sent = closes();
    const closedOnDevice = async (reason: string, timeout = 1_000) => {
      await vi.waitFor(
        async () =>
          expect(await session()).toMatchObject({
            endReason: reason,
            password: null,
            endedAt: expect.any(Date),
          }),
        { timeout },
      );
      expect(closes()).toBe(++sent);
    };

    // Logout: the tunnel checks the console session.
    await open();
    let t = await connectViewer();
    await app.get<Auth>(AUTH).api.signOut({
      headers: new Headers({ cookie: operator }),
    });
    await ended(t, /sessione della console è terminata/);
    await closedOnDevice('signed_out');
    operator = await login(app, 'op@example.test', password);

    // A role change ends the console sessions of the user.
    await open();
    t = await connectViewer();
    const { id: operatorId } = await prisma.user.findFirstOrThrow({
      where: { email: 'op@example.test' },
    });
    await http()
      .patch(`/api/users/${operatorId}`)
      .set('Cookie', admin)
      .set(sameOrigin(app))
      .send({ role: 'viewer' })
      .expect(200);
    await ended(t, /ruolo è cambiato/);
    await closedOnDevice('signed_out');
    await http()
      .patch(`/api/users/${operatorId}`)
      .set('Cookie', admin)
      .set(sameOrigin(app))
      .send({ role: 'technician' })
      .expect(200);
    operator = await login(app, 'op@example.test', password);

    // The policy changes to view only: a control session ends, before the new configuration.
    await open();
    t = await connectViewer();
    const path = `/api/devices/${device.deviceId}/configuration`;
    const body = { overrides: { 'assist.mode': 'view' } };
    const preview = await http()
      .post(`${path}/preview`)
      .set('Cookie', admin)
      .send(body)
      .expect(200);
    await http()
      .patch(path)
      .set('Cookie', admin)
      .send({ ...body, revision: (preview.body as Preview).revision })
      .expect(204);
    await ended(t, /non consente più/);
    await closedOnDevice('policy');
    await vi.waitFor(() => {
      const order = commands.map((c) => c.type);
      expect(order.lastIndexOf('config.apply')).toBeGreaterThan(
        order.lastIndexOf('assist.close'),
      );
    });

    // View only goes to guacd too; the device side ending the connection ends the assistance at once.
    await open();
    t = await connectViewer();
    expect(connectArgs(t.guacd.received)['read-only']).toBe('true');
    t.guacd.socket.destroy();
    await t.closed;
    await closedOnDevice('remote_closed');

    // The browser leaves: back within the grace period the session goes on, otherwise it ends.
    await open();
    t = await connectViewer();
    t.ws.close();
    await t.closed;
    t = await connectViewer();
    t.ws.close();
    await t.closed;
    expect((await session()).endReason).toBeNull();
    await closedOnDevice('disconnected', 15_000);

    // Nobody connects in time.
    await open();
    app.get(ActivitiesService).expectViewer((await session()).id, 0, 'timeout');
    await closedOnDevice('timeout');

    // Offline: the access ends at once, the sharing when the device is back (same boot).
    await open();
    t = await connectViewer();
    agent.stream.destroy();
    await ended(t, /si è scollegato/);
    expect(await session()).toMatchObject({
      endReason: 'offline',
      endedAt: null,
    });
    await connectAgent();
    await closedOnDevice('offline');

    // Termina while the device is still opening: the close follows the opening.
    holdOpen = true;
    await vi.waitFor(async () =>
      expect(
        (
          await http()
            .post(`/api/devices/${device.deviceId}/assist`)
            .set('Cookie', operator)
        ).status,
      ).toBe(202),
    );
    await vi.waitFor(() => expect(held).toBeDefined());
    await http()
      .post(`/api/devices/${device.deviceId}/assist/close`)
      .set('Cookie', operator)
      .expect(204);
    expect((await summary()).assist.session?.state).toBe('closing');
    expect(await session()).toMatchObject({
      endReason: 'closed',
      password: null,
    });
    await answer(held!.commandId, { state: 'succeeded' });
    await closedOnDevice('closed');
    holdOpen = false;

    // A failed close is not repeated by itself (not even at a hello): Termina sends it again.
    await open();
    failClose = true;
    await http()
      .post(`/api/devices/${device.deviceId}/assist/close`)
      .set('Cookie', operator)
      .expect(204);
    await vi.waitFor(() => expect(closes()).toBe(++sent));
    await hello();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(closes()).toBe(sent);
    expect((await summary()).assist.session?.state).toBe('closing');
    failClose = false;
    await http()
      .post(`/api/devices/${device.deviceId}/assist/close`)
      .set('Cookie', operator)
      .expect(204);
    await closedOnDevice('closed');
  }, 60_000);
});
