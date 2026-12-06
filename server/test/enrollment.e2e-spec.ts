import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import mqtt, { type MqttClient } from 'mqtt';
import request from 'supertest';
import type {
  DeviceSummary,
  EnrollmentCommand,
  Hardware,
} from '../src/devices/devices.types.js';
import { ROOT_GROUP_ID } from '../src/config/tree.js';
import { dynsec } from '../src/dynsec.js';
import { MqttService } from '../src/mqtt.service.js';
import { PrismaService } from '../src/prisma.service.js';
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
  const enrolled = async (
    token: string,
    deviceId?: string,
    hardware?: Hardware,
  ) => {
    const credentials = await enroll(app, token, deviceId, hardware);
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

  it('removes a device from management, also a revoked one, keeping its record', async () => {
    const token = await enrollmentToken(app, admin);
    const managed = await enrolled(token);
    const revoked = await enrolled(token);
    for (const { deviceId } of [managed, revoked]) {
      await setEnrollment(app, admin, deviceId, 'registered').expect(200);
    }
    await setEnrollment(app, admin, revoked.deviceId, 'revoked').expect(200);
    const device = await connect(managed);
    await setEnrollment(app, technician, managed.deviceId, 'removed').expect(
      403,
    );

    await setEnrollment(app, admin, managed.deviceId, 'removed').expect(200);
    await vi.waitFor(() => expect(device.connected).toBe(false));
    await expect(connect(managed)).rejects.toThrow();
    await setEnrollment(app, admin, revoked.deviceId, 'removed').expect(200);
    const ids = (await devices()).map((d) => d.id);
    expect(ids).not.toContain(managed.deviceId);
    expect(ids).not.toContain(revoked.deviceId);
    // Kept for the history, reachable by its link; removing it again changes nothing.
    await request(app.getHttpServer())
      .get(`/api/devices/${managed.deviceId}`)
      .set('Cookie', admin)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ enrollment: 'removed' }),
      );
    await setEnrollment(app, admin, managed.deviceId, 'removed').expect(409);
    // A removed device does not keep its group from being deleted: the root keeps it.
    const prisma = app.get(PrismaService);
    const group = await prisma.group.create({
      data: { name: 'Magazzino', parentId: ROOT_GROUP_ID },
    });
    await prisma.device.update({
      where: { id: managed.deviceId },
      data: { groupId: group.id },
    });
    await request(app.getHttpServer())
      .delete(`/api/groups/${group.id}`)
      .set('Cookie', admin)
      .set(sameOrigin(app))
      .expect(204);
    await expect(
      prisma.device.findUniqueOrThrow({ where: { id: managed.deviceId } }),
    ).resolves.toMatchObject({ groupId: ROOT_GROUP_ID });
    // The installation cannot come back by itself: a new enrollment needs a new identity.
    await request(app.getHttpServer())
      .post('/api/enrollments')
      .send({
        token,
        deviceId: managed.deviceId,
        hostname: 'tc',
        osName: 'Ubuntu 26.04 LTS',
        addresses: [],
        agentVersion: '0.1.0',
      })
      .expect(409);
    const audit = await app.get(PrismaService).auditEvent.findMany({
      where: { targetId: managed.deviceId, action: 'device.removed' },
    });
    expect(audit).toHaveLength(1);
  });

  it('reassociates a reinstalled device only when the admin confirms it', async () => {
    const prisma = app.get(PrismaService);
    const hardware: Hardware = {
      uuid: '420eb8f2-3ffb-5103-37a3-67be0bdcb9a9',
      vendor: 'VMware, Inc.',
      serial: 'VMware-42 0e b8 f2',
    };
    const token = await enrollmentToken(app, admin);
    const old = await enrolled(token, undefined, hardware);
    await setEnrollment(app, admin, old.deviceId, 'registered').expect(200);
    const group = await prisma.group.create({
      data: { name: 'Cassa', parentId: ROOT_GROUP_ID },
    });
    await prisma.device.update({
      where: { id: old.deviceId },
      data: {
        name: 'Cassa 1',
        groupId: group.id,
        overrides: { 'assist.mode': 'control' },
      },
    });

    // The same machine reinstalled: a new identity, the request shown in the old device's row.
    const reinstalled = await enrolled(token, undefined, hardware);
    const row = (await devices()).find((d) => d.id === old.deviceId);
    expect(row?.replacement).toMatchObject({
      id: reinstalled.deviceId,
      enrollment: 'pending',
    });
    expect((await devices()).map((d) => d.id)).not.toContain(
      reinstalled.deviceId,
    );
    // Not authorized before the admin decides: still only its presence on the broker.
    const pending = await connect(reinstalled);
    await expect(
      pending.publishAsync(topic(reinstalled.deviceId, 'events'), '{}', {
        qos: 1,
      }),
    ).rejects.toThrow();

    // A second request with the same hardware: both stay separate, nothing is proposed.
    const other = await enrolled(token, undefined, hardware);
    const ambiguous = await devices();
    expect(ambiguous.find((d) => d.id === old.deviceId)?.replacement).toBe(
      null,
    );
    expect(ambiguous.map((d) => d.id)).toEqual(
      expect.arrayContaining([reinstalled.deviceId, other.deviceId]),
    );
    await setEnrollment(app, admin, other.deviceId, 'rejected').expect(200);

    // The old installation is back online: no replacement, not even on request.
    const back = await connect(old);
    const sessionId = crypto.randomUUID();
    const status = (type: string, payload: object) =>
      back.publishAsync(
        topic(old.deviceId, 'status'),
        JSON.stringify({
          schemaVersion: 1,
          messageId: crypto.randomUUID(),
          type,
          timestamp: new Date().toISOString(),
          payload,
        }),
        { qos: 1 },
      );
    await status('status.hello', {
      agentVersion: '0.9.0',
      bootId: crypto.randomUUID(),
      sessionId,
      hostname: 'tc',
      osName: 'Ubuntu 26.04 LTS',
      addresses: [],
      capabilities: [],
      hardware,
    });
    await vi.waitFor(async () =>
      expect(
        (await devices()).find((d) => d.id === old.deviceId),
      ).toMatchObject({ presence: 'online', replacement: null }),
    );
    await setEnrollment(
      app,
      admin,
      reinstalled.deviceId,
      'registered',
      old.deviceId,
    ).expect(409);
    await status('status.offline', { sessionId });
    await back.endAsync(true);
    await vi.waitFor(async () =>
      expect(
        (await devices()).find((d) => d.id === old.deviceId)?.replacement?.id,
      ).toBe(reinstalled.deviceId),
    );

    await setEnrollment(
      app,
      technician,
      reinstalled.deviceId,
      'registered',
      old.deviceId,
    ).expect(403);
    await setEnrollment(
      app,
      admin,
      reinstalled.deviceId,
      'rejected',
      old.deviceId,
    ).expect(400);
    const response = await setEnrollment(
      app,
      admin,
      reinstalled.deviceId,
      'registered',
      old.deviceId,
    ).expect(200);
    expect(response.body).toMatchObject({
      enrollment: 'registered',
      name: 'Cassa 1',
      groupId: group.id,
      replacesId: old.deviceId,
    });
    await expect(
      prisma.device.findUniqueOrThrow({ where: { id: reinstalled.deviceId } }),
    ).resolves.toMatchObject({ overrides: { 'assist.mode': 'control' } });
    await expect(
      prisma.device.findUniqueOrThrow({ where: { id: old.deviceId } }),
    ).resolves.toMatchObject({ enrollment: 'removed', presence: 'offline' });
    // The old credentials no longer work, the new installation now has the device role.
    await expect(connect(old)).rejects.toThrow();
    const approved = await connect(reinstalled);
    await approved.publishAsync(topic(reinstalled.deviceId, 'events'), '{}', {
      qos: 1,
    });
    const listed = (await devices()).filter((d) =>
      [old.deviceId, reinstalled.deviceId].includes(d.id),
    );
    expect(listed.map((d) => d.id)).toEqual([reinstalled.deviceId]);
    // Done once: repeating it changes nothing.
    await setEnrollment(
      app,
      admin,
      reinstalled.deviceId,
      'registered',
      old.deviceId,
    ).expect(409);
    const audit = await prisma.auditEvent.findMany({
      where: { targetId: { in: [old.deviceId, reinstalled.deviceId] } },
    });
    expect(audit.map((event) => event.action).sort()).toEqual([
      'device.reassociated',
      'device.registered',
      'device.removed',
    ]);
  });

  it('lets one of two concurrent decisions win, with the broker in step', async () => {
    const token = await enrollmentToken(app, admin);
    const request = await enrolled(token);
    const decisions = await Promise.all([
      setEnrollment(app, admin, request.deviceId, 'registered'),
      setEnrollment(app, admin, request.deviceId, 'rejected'),
    ]);
    expect(decisions.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    if (decisions[0]!.status === 200) {
      const device = await connect(request);
      await device.publishAsync(topic(request.deviceId, 'events'), '{}', {
        qos: 1,
      });
      await setEnrollment(app, admin, request.deviceId, 'revoked').expect(200);
    } else {
      await expect(connect(request)).rejects.toThrow();
    }

    // The same reassociation sent twice: one replaces the device, the other changes nothing.
    const hardware: Hardware = {
      uuid: crypto.randomUUID(),
      vendor: 'ThinMe test',
      serial: crypto.randomUUID(),
    };
    const old = await enrolled(token, undefined, hardware);
    await setEnrollment(app, admin, old.deviceId, 'registered').expect(200);
    const reinstalled = await enrolled(token, undefined, hardware);
    const twice = await Promise.all(
      [1, 2].map(() =>
        setEnrollment(
          app,
          admin,
          reinstalled.deviceId,
          'registered',
          old.deviceId,
        ),
      ),
    );
    expect(twice.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const approved = await connect(reinstalled);
    await approved.publishAsync(topic(reinstalled.deviceId, 'events'), '{}', {
      qos: 1,
    });
    await expect(connect(old)).rejects.toThrow();
  });

  it('registers a removed PC again only with an explicit new identity', async () => {
    const prisma = app.get(PrismaService);
    const token = await enrollmentToken(app, admin);
    const pc = await enrolled(token);
    await setEnrollment(app, admin, pc.deviceId, 'registered').expect(200);
    const again = (previousId: string, deviceId = crypto.randomUUID()) =>
      request(app.getHttpServer()).post('/api/enrollments').send({
        token,
        deviceId,
        previousId,
        hostname: 'tc-101',
        osName: 'Ubuntu 26.04 LTS',
        addresses: [],
        agentVersion: '0.10.0',
      });
    // Still managed, or unknown here: nothing changes.
    await again(pc.deviceId).expect(409);
    await again(crypto.randomUUID()).expect(409);
    expect(await prisma.device.count({ where: { hostname: 'tc-101' } })).toBe(
      0,
    );

    await setEnrollment(app, admin, pc.deviceId, 'removed').expect(200);
    const next = crypto.randomUUID();
    created.push(next);
    const { password } = (await again(pc.deviceId, next).expect(201)).body as {
      password: string;
    };
    // A request like any other: only its presence until an admin adopts it; the old identity stays removed.
    expect((await devices()).find((d) => d.id === next)).toMatchObject({
      enrollment: 'pending',
    });
    const pending = await connect({ deviceId: next, password });
    await expect(
      pending.publishAsync(topic(next, 'events'), '{}', { qos: 1 }),
    ).rejects.toThrow();
    await expect(connect(pc)).rejects.toThrow();
    await expect(
      prisma.device.findUniqueOrThrow({ where: { id: pc.deviceId } }),
    ).resolves.toMatchObject({ enrollment: 'removed' });
  });
});
