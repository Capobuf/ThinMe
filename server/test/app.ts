import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { APP_OPTIONS, AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/password.js';
import { PrismaService } from '../src/prisma.service.js';

export async function startApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication(APP_OPTIONS);
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  return app;
}

export async function createUser(
  app: INestApplication,
  username: string,
  password: string,
): Promise<void> {
  await app.get(PrismaService).user.create({
    data: {
      username,
      displayName: username,
      passwordHash: await hashPassword(password),
    },
  });
}

/** Logs in and returns the session cookie for later requests. */
export async function login(
  app: INestApplication,
  username: string,
  password: string,
): Promise<string> {
  const response = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ username, password })
    .expect(200);
  return response.get('Set-Cookie')![0]!.split(';')[0]!;
}
