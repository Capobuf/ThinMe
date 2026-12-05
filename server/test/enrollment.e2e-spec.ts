import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import mqtt, { type MqttClient } from 'mqtt';
import request from 'supertest';
import type {
  DeviceSummary,
  EnrollmentCommand,
} from '../src/devices/devices.types.js';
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

const topic = (deviceId: string, name: string) =>
  `thinme/v1/devices/${deviceId}/${name}`;

describe('device enrollment', () => {
  const password = 'correct horse battery staple';
  let app: INestApplication;
  let admin: string;
  let technician: string;
  const created: string[] = [];
  const clients: MqttClient[] = [];

  const connect = async ({ deviceId, password }: DeviceCredentials) => {
    const client = await mqtt.connectAsync(process.env.MQTT_URL!, {
      protocolVersion: 5,
      clientId: deviceId,
      username: deviceId,
      password,
      reconnectPeriod: 0,
    });
    clients.push(client);
    return client;
  };
  const devices = async (): Promise<DeviceSummary[]> =>
    (
      await request(app.getHttpServer())
        .get('/api/devices')
        .set('Cookie', admin)
        .expect(200)
    ).body as DeviceSummary[];
  const enrolled = async (token: string, deviceId?: string) => {
    const credentials = await enroll(app, token, deviceId);
    created.push(credentials.deviceId);
    return credentials;
  };

  beforeAll(async () => {
    app = await startApp();
    const prisma = app.get(PrismaService);
    await prisma.device.deleteMany();
    await prisma.user.deleteMany();
    await prisma.settings.update({
      where: { id: 1 },
      data: { managerUrl: 'http://192.0.2.1:5173/' },
    });
    await createUser(app, 'admin@example.test', password, 'admin');
    await createUser(app, 'tech@example.test', password, 'technician');
    admin = await login(app, 'admin@example.test', password);
    technician = await login(app, 'tech@example.test', password);
    await vi.waitFor(() => expect(app.get(MqttService).connected).toBe(true));
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.endAsync(true)));
    for (const username of created) {
      await dynsec(app.get(MqttService).client, {
        command: 'deleteClient',
        username,
      }).catch(() => undefined); // rejected and revoked ones are already gone
    }
    await app.close();
  });

  it('gives admins an install command that checks the installer', async () => {
    await request(app.getHttpServer())
      .post('/api/enrollment-tokens')
      .set('Cookie', technician)
      .expect(403);
    const response = await request(app.getHttpServer())
      .post('/api/enrollment-tokens')
      .set('Cookie', admin)
      .expect(201);
    const { command, expiresAt } = response.body as EnrollmentCommand;
    const installer = readFileSync(
      join(process.env.AGENT_DIST_DIR!, 'install.sh'),
    );
    expect(command).toContain(
      "wget -qO thinme-install.sh 'http://192.0.2.1:5173/api/agent/install.sh'",
    );
    expect(command).toContain(
      createHash('sha256').update(installer).digest('hex'),
    );
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(23 * 3600_000);
    await request(app.getHttpServer())
      .get('/api/agent/install.sh')
      .expect(200, installer.toString());
  });

  it('keeps a pending installation to its presence, once', async () => {
    const token = await enrollmentToken(app, admin);
    await request(app.getHttpServer())
      .post('/api/enrollments')
      .send({
        token: 'wrong',
        deviceId: crypto.randomUUID(),
        hostname: 'tc',
        osName: 'Ubuntu 26.04 LTS',
        addresses: [],
        agentVersion: '0.1.0',
      })
      .expect(401);
    const first = await enrolled(token);
    // A retry of the same installation replaces its password, never adds a device.
    const retry = await enrolled(token, first.deviceId);
    await expect(connect(first)).rejects.toThrow();
    const client = await connect(retry);
    await client.publishAsync(topic(retry.deviceId, 'status'), '', {
      qos: 1,
    });
    await expect(
      client.publishAsync(topic(retry.deviceId, 'events'), '{}', { qos: 1 }),
    ).rejects.toThrow();

    const listed = (await devices()).filter((d) => d.id === first.deviceId);
    expect(listed).toEqual([
      expect.objectContaining({
        enrollment: 'pending',
        hostname: `tc-${first.deviceId.slice(0, 8)}`,
        addresses: ['192.0.2.10'],
      }),
    ]);
    expect(JSON.stringify(listed)).not.toContain(retry.password);

    await app.get(PrismaService).enrollmentToken.updateMany({
      data: { expiresAt: new Date() },
    });
    await request(app.getHttpServer())
      .post('/api/enrollments')
      .send({
        token,
        deviceId: crypto.randomUUID(),
        hostname: 'tc',
        osName: 'Ubuntu 26.04 LTS',
        addresses: [],
        agentVersion: '0.1.0',
      })
      .expect(401);
  });

  it('approves, rejects and revokes, cutting the broker identity', async () => {
    const token = await enrollmentToken(app, admin);
    const approved = await enrolled(token);
    const rejected = await enrolled(token);
    await setEnrollment(
      app,
      technician,
      approved.deviceId,
      'registered',
    ).expect(403);

    await setEnrollment(app, admin, approved.deviceId, 'registered').expect(
      200,
    );
    const device = await connect(approved);
    await device.publishAsync(topic(approved.deviceId, 'events'), '{}', {
      qos: 1,
    });
    await setEnrollment(app, admin, approved.deviceId, 'rejected').expect(409);

    const pending = await connect(rejected);
    await setEnrollment(app, admin, rejected.deviceId, 'rejected').expect(200);
    await vi.waitFor(() => expect(pending.connected).toBe(false));
    await expect(connect(rejected)).rejects.toThrow();
    expect((await devices()).map((d) => d.id)).not.toContain(rejected.deviceId);

    await setEnrollment(app, admin, approved.deviceId, 'revoked').expect(200);
    await vi.waitFor(() => expect(device.connected).toBe(false));
    await expect(connect(approved)).rejects.toThrow();
    expect(
      (await devices()).find((d) => d.id === approved.deviceId),
    ).toMatchObject({ enrollment: 'revoked', presence: 'offline' });
    // Revoked stays revoked: the same installation cannot enroll again.
    await request(app.getHttpServer())
      .post('/api/enrollments')
      .send({
        token,
        deviceId: approved.deviceId,
        hostname: 'tc',
        osName: 'Ubuntu 26.04 LTS',
        addresses: [],
        agentVersion: '0.1.0',
      })
      .expect(409);

    const audit = await app.get(PrismaService).auditEvent.findMany({
      where: { targetId: { in: [approved.deviceId, rejected.deviceId] } },
    });
    expect(audit.map((event) => event.action).sort()).toEqual([
      'device.registered',
      'device.rejected',
      'device.revoked',
    ]);
  });
});
