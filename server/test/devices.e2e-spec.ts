import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import mqtt, { type MqttClient } from 'mqtt';
import request from 'supertest';
import type { DeviceSummary } from '../src/devices/devices.types.js';
import { dynsec } from '../src/dynsec.js';
import { MqttService } from '../src/mqtt.service.js';
import { PrismaService } from '../src/prisma.service.js';
import {
  createUser,
  type DeviceCredentials,
  enroll,
  enrollmentToken,
  login,
  setEnrollment,
  startApp,
} from './app.js';

const fixture = (path: string) =>
  readFileSync(
    createRequire(import.meta.url).resolve(
      `@thinme/protocol/v1/fixtures/status/${path}`,
    ),
  );
const statusTopic = (deviceId: string) =>
  `thinme/v1/devices/${deviceId}/status`;

describe('device presence', () => {
  const password = 'correct horse battery staple';
  let app: INestApplication;
  let cookie: string;
  let first: DeviceCredentials;
  let second: DeviceCredentials;

  const connected = () =>
    vi.waitFor(() => expect(app.get(MqttService).connected).toBe(true), {
      timeout: 5_000,
    });

  const device = async (id: string): Promise<DeviceSummary> => {
    const response = await request(app.getHttpServer())
      .get('/api/devices')
      .set('Cookie', cookie)
      .expect(200);
    return (response.body as DeviceSummary[]).find((d) => d.id === id)!;
  };

  const connectDevice = ({ deviceId, password }: DeviceCredentials) =>
    mqtt.connectAsync(process.env.MQTT_URL!, {
      protocolVersion: 5,
      clientId: deviceId,
      username: deviceId,
      password,
      reconnectPeriod: 0,
      will: {
        topic: statusTopic(deviceId),
        payload: fixture('valid/offline.json'),
        qos: 1,
        retain: true,
      },
    });

  const hello = (client: MqttClient, deviceId: string) =>
    client.publishAsync(statusTopic(deviceId), fixture('valid/hello.json'), {
      qos: 1,
      retain: true,
    });

  beforeAll(async () => {
    app = await startApp();
    const prisma = app.get(PrismaService);
    await prisma.device.deleteMany();
    await prisma.user.deleteMany();
    await prisma.settings.update({
      where: { id: 1 },
      data: { managerUrl: 'http://192.0.2.1:5173' },
    });
    await createUser(app, 'admin@example.test', password, 'admin');
    cookie = await login(app, 'admin@example.test', password);
    await connected();
    const token = await enrollmentToken(app, cookie);
    first = await enroll(app, token);
    second = await enroll(app, token);
    for (const { deviceId } of [first, second]) {
      await setEnrollment(app, cookie, deviceId, 'registered').expect(200);
    }
  });

  afterAll(async () => {
    for (const credentials of [first, second]) {
      // Clears the retained status, so the shared broker does not keep test devices.
      const client = await connectDevice(credentials);
      await client.publishAsync(statusTopic(credentials.deviceId), '', {
        qos: 1,
        retain: true,
      });
      await client.endAsync();
      await dynsec(app.get(MqttService).client, {
        command: 'deleteClient',
        username: credentials.deviceId,
      });
    }
    await app.close();
  });

  it('goes online on hello and offline when the connection drops', async () => {
    const client = await connectDevice(first);
    await hello(client, first.deviceId);
    await vi.waitFor(async () =>
      expect(await device(first.deviceId)).toMatchObject({
        presence: 'online',
        agentVersion: '0.1.0',
      }),
    );
    client.stream.destroy(); // no DISCONNECT: the broker publishes the will
    await vi.waitFor(async () =>
      expect((await device(first.deviceId)).presence).toBe('offline'),
    );
    await client.endAsync(true);
  });

  it('refuses topics of other devices and ignores invalid messages', async () => {
    await expect(
      mqtt.connectAsync(process.env.MQTT_URL!, {
        protocolVersion: 5,
        clientId: second.deviceId, // would take over the other device's session
        username: first.deviceId,
        password: first.password,
        reconnectPeriod: 0,
      }),
    ).rejects.toThrow();
    const client = await connectDevice(first);
    try {
      await expect(hello(client, second.deviceId)).rejects.toThrow();
      const before = await device(first.deviceId);
      // Would set the agent version if accepted; the valid offline after it marks the queue as drained.
      await client.publishAsync(
        statusTopic(first.deviceId),
        JSON.stringify({
          ...JSON.parse(fixture('valid/hello.json').toString()),
          payload: { agentVersion: 'rejected', sessionId: 'x' },
        }),
        { qos: 1 },
      );
      await client.publishAsync(
        statusTopic(first.deviceId),
        fixture('valid/offline.json'),
        { qos: 1 },
      );
      await vi.waitFor(async () =>
        expect((await device(first.deviceId)).presenceChangedAt).not.toBe(
          before.presenceChangedAt,
        ),
      );
      expect((await device(first.deviceId)).agentVersion).toBe('0.1.0');
    } finally {
      await client.endAsync();
    }
  });

  it('streams device.changed events to the console', async () => {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const abort = new AbortController();
    const response = await fetch(`http://127.0.0.1:${port}/api/events`, {
      headers: { Cookie: cookie },
      signal: abort.signal,
    });
    const reader = response.body!.getReader();
    const client = await connectDevice(second);
    try {
      await hello(client, second.deviceId);
      let received = '';
      while (!received.includes(second.deviceId)) {
        const { value } = await reader.read();
        received += new TextDecoder().decode(value);
      }
      expect(received).toContain('event: keepalive');
      expect(received).toContain('event: device.changed');
    } finally {
      abort.abort();
      await client.endAsync();
    }
  });

  it('repairs presence from the broker after a failed write', async () => {
    const client = await connectDevice(first);
    await hello(client, first.deviceId);
    await vi.waitFor(async () =>
      expect((await device(first.deviceId)).presence).toBe('online'),
    );
    const updateMany = vi
      .spyOn(app.get(PrismaService).device, 'updateMany')
      .mockRejectedValueOnce(new Error('database restarting'));
    try {
      client.stream.destroy(); // the will's offline write fails
      await vi.waitFor(() => expect(updateMany).toHaveBeenCalled());
      expect((await device(first.deviceId)).presence).toBe('online');
      await vi.waitFor(
        async () =>
          expect((await device(first.deviceId)).presence).toBe('offline'),
        { timeout: 10_000 },
      );
    } finally {
      updateMany.mockRestore();
      await client.endAsync(true);
    }
  }, 15_000);

  it('gives itself the manager role on a broker that lacks it, then works again', async () => {
    const { client } = app.get(MqttService);
    const username = client.options.username!;
    const roles = async () =>
      (
        await dynsec<{ client: { roles: { rolename: string }[] } }>(client, {
          command: 'getClient',
          username,
        })
      ).client.roles.map((role) => role.rolename);
    // Removing the role closes the server's connection; the reconnection gives it back.
    await dynsec(client, {
      command: 'removeClientRole',
      username,
      rolename: 'thinme-manager',
    });
    await vi.waitFor(
      async () => expect(await roles()).toContain('thinme-manager'),
      { timeout: 15_000 },
    );
    const device1 = await connectDevice(first);
    try {
      await hello(device1, first.deviceId);
      await vi.waitFor(
        async () =>
          expect((await device(first.deviceId)).presence).toBe('online'),
        { timeout: 10_000 },
      );
    } finally {
      await device1.endAsync(true);
    }
  }, 30_000);

  it('takes presence from the broker after a server restart', async () => {
    const client = await connectDevice(first);
    try {
      await hello(client, first.deviceId);
      await vi.waitFor(async () =>
        expect((await device(first.deviceId)).presence).toBe('online'),
      );
      const { port } = app.getHttpServer().address() as AddressInfo;
      // An open console stream must not hold the shutdown.
      const stream = await fetch(`http://127.0.0.1:${port}/api/events`, {
        headers: { Cookie: cookie },
      });
      await app.close();
      await stream.body!.cancel().catch(() => undefined);
      // State that went stale while the server was down.
      const prisma = new PrismaService();
      await prisma.device.update({
        where: { id: first.deviceId },
        data: { presence: 'offline' },
      });
      await prisma.device.update({
        where: { id: second.deviceId },
        data: { presence: 'online' },
      });
      await prisma.$disconnect();
      app = await startApp();
      await connected();
      await vi.waitFor(async () => {
        expect((await device(first.deviceId)).presence).toBe('online');
        expect((await device(second.deviceId)).presence).toBe('offline');
      });
    } finally {
      await client.endAsync();
    }
  });
});
