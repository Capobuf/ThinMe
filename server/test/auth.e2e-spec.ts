import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma.service.js';
import { createUser, login, startApp } from './app.js';

describe('console sessions', () => {
  const password = 'correct horse battery staple';
  let app: INestApplication;

  beforeAll(async () => {
    app = await startApp();
    await app.get(PrismaService).user.deleteMany();
    await createUser(app, 'admin', password);
    await createUser(app, 'throttled', password);
  });

  afterAll(() => app.close());

  it('logs in with an HttpOnly cookie and logs out', async () => {
    const http = request(app.getHttpServer());
    await http.get('/api/devices').expect(401);
    const response = await http
      .post('/api/auth/login')
      .send({ username: ' Admin ', password })
      .expect(200);
    expect(response.body).toMatchObject({ username: 'admin' });
    const cookie = response.get('Set-Cookie')![0]!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const session = cookie.split(';')[0]!;
    await http.get('/api/auth/me').set('Cookie', session).expect(200);
    await http.post('/api/auth/logout').set('Cookie', session).expect(204);
    await http.get('/api/auth/me').set('Cookie', session).expect(401);
  });

  it('blocks a user after five wrong passwords, also in parallel and after the window', async () => {
    const http = request(app.getHttpServer());
    const attempts = (n: number) =>
      Promise.all(
        Array.from({ length: n }, () =>
          http
            .post('/api/auth/login')
            .send({ username: 'throttled', password: 'wrong' })
            .then((r) => r.status),
        ),
      );
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      expect((await attempts(8)).sort((a, b) => a - b)).toEqual([
        401, 401, 401, 401, 401, 429, 429, 429,
      ]);
      await http
        .post('/api/auth/login')
        .send({ username: 'throttled', password })
        .expect(429);
      vi.setSystemTime(Date.now() + 16 * 60_000);
      expect((await attempts(6)).sort((a, b) => a - b)).toEqual([
        401, 401, 401, 401, 401, 429,
      ]);
    } finally {
      vi.useRealTimers();
    }
    await login(app, 'admin', password);
  });

  it('rejects mutations from another origin', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('Origin', 'http://elsewhere.example')
      .send({ username: 'admin', password })
      .expect(403);
  });
});
