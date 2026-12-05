import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma.service.js';
import type { UserSummary } from '../src/users/users.types.js';
import { createUser, login, sameOrigin, startApp } from './app.js';

describe('console users and roles', () => {
  const password = 'correct horse battery staple';
  let app: INestApplication;
  let prisma: PrismaService;
  let admin: string;

  const http = () => request(app.getHttpServer());
  const patch = (cookie: string, id: string, body: object) =>
    http()
      .patch(`/api/users/${id}`)
      .set('Cookie', cookie)
      .set(sameOrigin(app))
      .send(body);

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    await prisma.user.deleteMany();
    await createUser(app, 'admin@example.test', password, 'admin');
    admin = await login(app, 'admin@example.test', password);
  });

  afterAll(() => app.close());

  it('lets only admins manage users, with the Refine list contract', async () => {
    const tech = await createUser(
      app,
      'tech@example.test',
      password,
      'technician',
    );
    await createUser(app, 'viewer@example.test', password, 'viewer');
    const created = await http()
      .post('/api/users')
      .set('Cookie', admin)
      .set(sameOrigin(app))
      .send({
        name: 'Nuovo',
        email: 'new@example.test',
        password,
        role: 'viewer',
      })
      .expect(201);
    expect(created.body).toMatchObject({
      email: 'new@example.test',
      active: true,
    });
    const invalid = await http()
      .post('/api/users')
      .set('Cookie', admin)
      .set(sameOrigin(app))
      .send({
        name: 'X',
        email: 'not-an-email',
        password,
        role: 'root',
        extra: 1,
      })
      .expect(400);
    expect(invalid.body).toEqual({
      statusCode: 400,
      message: 'Dati non validi.',
      errors: {
        email: ['Indirizzo email non valido.'],
        role: ['Valore non consentito.'],
        extra: ['Campo non previsto.'],
      },
    });
    const page = await http()
      .get('/api/users?_start=1&_end=3&_sort=email&_order=asc')
      .set('Cookie', admin)
      .expect(200);
    expect(page.get('X-Total-Count')).toBe('4');
    expect((page.body as UserSummary[]).map((u) => u.email)).toEqual([
      'new@example.test',
      'tech@example.test',
    ]);
    const search = await http()
      .get('/api/users?q=VIEW')
      .set('Cookie', admin)
      .expect(200);
    expect(search.body).toHaveLength(1);

    for (const email of ['tech@example.test', 'viewer@example.test']) {
      const cookie = await login(app, email, password);
      await http().get('/api/users').set('Cookie', cookie).expect(403);
      await patch(cookie, tech, { role: 'admin' }).expect(403);
      await http()
        .patch('/api/settings/general')
        .set('Cookie', cookie)
        .set(sameOrigin(app))
        .send({ companyName: 'X' })
        .expect(403);
      await http().get('/api/devices').set('Cookie', cookie).expect(200);
      await http()
        .get('/api/settings/general')
        .set('Cookie', cookie)
        .expect(200);
    }
    await http().get('/api/users').expect(401);
  });

  it('ends sessions on role change, password reset and deactivation', async () => {
    const id = await createUser(
      app,
      'revoked@example.test',
      password,
      'technician',
    );
    let cookie = await login(app, 'revoked@example.test', password);
    await patch(admin, id, { role: 'viewer' }).expect(200);
    await http().get('/api/devices').set('Cookie', cookie).expect(401);

    cookie = await login(app, 'revoked@example.test', password);
    await http()
      .post(`/api/users/${id}/password`)
      .set('Cookie', admin)
      .set(sameOrigin(app))
      .send({ password: 'another long password' })
      .expect(204);
    await http().get('/api/devices').set('Cookie', cookie).expect(401);

    cookie = await login(app, 'revoked@example.test', 'another long password');
    await patch(admin, id, { active: false }).expect(200);
    await http().get('/api/devices').set('Cookie', cookie).expect(401);
    await expect(
      login(app, 'revoked@example.test', 'another long password'),
    ).rejects.toThrow();
    await patch(admin, id, { active: true }).expect(200);
    await login(app, 'revoked@example.test', 'another long password');

    expect(
      (await prisma.auditEvent.findMany({ where: { targetId: id } })).map(
        (e) => e.action,
      ),
    ).toEqual([
      'user.role',
      'user.password_reset',
      'user.deactivate',
      'user.activate',
    ]);
  });

  it('lets an admin give up their own role', async () => {
    const id = await createUser(app, 'leaving@example.test', password, 'admin');
    const cookie = await login(app, 'leaving@example.test', password);
    await patch(cookie, id, { role: 'technician' }).expect(200);
    await http().get('/api/devices').set('Cookie', cookie).expect(401);
    expect(
      await prisma.auditEvent.count({
        where: { targetId: id, action: 'user.role' },
      }),
    ).toBe(1);
  });

  it('keeps one active admin, also against concurrent requests', async () => {
    const self = (
      await prisma.user.findUniqueOrThrow({
        where: { email: 'admin@example.test' },
      })
    ).id;
    await patch(admin, self, { role: 'viewer' }).expect(409);
    const second = await createUser(
      app,
      'admin2@example.test',
      password,
      'admin',
    );
    const other = await login(app, 'admin2@example.test', password);
    // Each admin demotes the other at the same time: one must be refused.
    const statuses = await Promise.all([
      patch(admin, second, { role: 'technician' }).then((r) => r.status),
      patch(other, self, { role: 'technician' }).then((r) => r.status),
    ]);
    expect(statuses.sort((a, b) => a - b)).toEqual([200, 409]);
    expect(
      await prisma.user.count({ where: { role: 'admin', banned: false } }),
    ).toBe(1);
  });

  it('closes the live stream when the session ends', async () => {
    const id = await createUser(app, 'stream@example.test', password, 'viewer');
    const cookie = await login(app, 'stream@example.test', password);
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    const controller = new AbortController();
    const response = await fetch(`http://127.0.0.1:${port}/api/events`, {
      headers: { Cookie: cookie },
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    await reader.read(); // first keepalive
    await prisma.session.deleteMany({ where: { userId: id } });
    // The stream ends at the next keepalive check (every 10 s).
    const started = Date.now();
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
    expect(Date.now() - started).toBeLessThan(12_000);
    controller.abort();
  }, 15_000);
});
