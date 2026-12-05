import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma.service.js';
import { createSetupToken } from '../src/settings/settings.service.js';
import { sameOrigin, startApp } from './app.js';

describe('setup and console sessions', () => {
  const password = 'correct horse battery staple';
  let app: INestApplication;
  let prisma: PrismaService;

  const setupBody = (token: string) => ({
    token,
    companyName: 'Acme',
    managerUrl: 'http://192.0.2.10:8080',
    name: 'Amministratore',
    email: 'admin@example.test',
    password,
  });

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    await prisma.user.deleteMany();
    await prisma.settings.update({
      where: { id: 1 },
      data: {
        companyName: null,
        managerUrl: null,
        setupTokenHash: null,
        setupTokenExpiresAt: null,
        setupCompletedAt: null,
      },
    });
  });

  afterAll(() => app.close());

  it('runs the one-time setup only with a valid token, and only once', async () => {
    const http = request(app.getHttpServer());
    await http.get('/api/setup').expect(200, { required: true });
    await http
      .post('/api/setup')
      .set(sameOrigin(app))
      .send(setupBody('not-the-token'))
      .expect(403);
    const token = (await createSetupToken(prisma))!;
    // Two concurrent requests with the same token: exactly one creates the admin.
    const statuses = await Promise.all(
      [0, 1].map(() =>
        http
          .post('/api/setup')
          .set(sameOrigin(app))
          .send(setupBody(token))
          .then((r) => r.status),
      ),
    );
    expect(statuses.sort((a, b) => a - b)).toEqual([204, 403]);
    await http.get('/api/setup').expect(200, { required: false });
    expect(await createSetupToken(prisma)).toBeNull();
    expect(await prisma.user.findMany()).toMatchObject([
      { email: 'admin@example.test', role: 'admin', banned: false },
    ]);
  });

  it('signs in with an HttpOnly SameSite=Strict cookie and signs out', async () => {
    const http = request(app.getHttpServer());
    await http.get('/api/devices').expect(401);
    const response = await http
      .post('/api/auth/sign-in/email')
      .set(sameOrigin(app))
      .send({ email: 'Admin@Example.test', password })
      .expect(200);
    const cookie = response.get('Set-Cookie')![0]!;
    expect(cookie).toMatch(/^thinme\.session_token=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).not.toMatch(/Secure/);
    const session = cookie.split(';')[0]!;
    await http.get('/api/devices').set('Cookie', session).expect(200);
    await http
      .post('/api/auth/sign-out')
      .set('Cookie', session)
      .set(sameOrigin(app))
      .expect(200);
    await http.get('/api/devices').set('Cookie', session).expect(401);
  });

  it('rate-limits sign-in attempts per client address', async () => {
    const http = request(app.getHttpServer());
    // The previous test used one sign-in of this 10 s window: two more are allowed, then 429.
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const response = await http
        .post('/api/auth/sign-in/email')
        .set(sameOrigin(app))
        // A client cannot pick its own address for the limiter.
        .set('X-Forwarded-For', `198.51.100.${i}`)
        .set('X-ThinMe-Client-IP', `198.51.100.${i}`)
        .send({ email: 'admin@example.test', password: 'wrong' });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([401, 401, 429]);
  });

  it('takes the client address from the proxy named by TRUST_PROXY', async () => {
    process.env.TRUST_PROXY = '1';
    const proxied = await startApp();
    try {
      const signIn = (client: string) =>
        request(proxied.getHttpServer())
          .post('/api/auth/sign-in/email')
          .set(sameOrigin(proxied))
          .set('X-Forwarded-For', client)
          .send({ email: 'admin@example.test', password: 'wrong' });
      const statuses = [];
      for (let i = 0; i < 4; i++) {
        statuses.push((await signIn('198.51.100.7')).status);
      }
      expect(statuses).toEqual([401, 401, 401, 429]);
      expect((await signIn('198.51.100.8')).status).toBe(401);
    } finally {
      process.env.TRUST_PROXY = '';
      await proxied.close();
    }
  });

  it('has no public sign-up and no direct admin endpoints', async () => {
    const http = request(app.getHttpServer());
    await http
      .post('/api/auth/sign-up/email')
      .set(sameOrigin(app))
      .send({ name: 'x', email: 'x@example.test', password })
      .expect(400);
    for (const path of ['create-user', 'set-role', 'impersonate-user']) {
      await http
        .post(`/api/auth/admin/${path}`)
        .set(sameOrigin(app))
        .send({})
        .expect(404);
    }
  });

  it('rejects mutations from another origin', async () => {
    const http = request(app.getHttpServer());
    await http
      .post('/api/setup')
      .set('Origin', 'http://elsewhere.example')
      .send(setupBody('x'))
      .expect(403);
    await http
      .post('/api/auth/sign-out')
      .set('Cookie', 'thinme.session_token=x')
      .set('Origin', 'http://elsewhere.example')
      .expect(403);
  });

  it('serves auth routes behind a chain of proxies', async () => {
    // Each proxy appends its scheme; Better Auth needs a single one to build the request URL.
    await request(app.getHttpServer())
      .get('/api/auth/get-session')
      .set('X-Forwarded-Proto', 'https,http')
      .expect(200);
  });
});
