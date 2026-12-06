import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { APP_OPTIONS, AppModule, setupApp } from '../src/app.module.js';
import { AUTH, type Auth } from '../src/auth/auth.js';
import type { Role } from '../src/auth/roles.js';
import type {
  EnrollmentCommand,
  EnrollmentCredentials,
  Hardware,
} from '../src/devices/devices.types.js';
import request from 'supertest';

export async function startApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app =
    moduleRef.createNestApplication<NestExpressApplication>(APP_OPTIONS);
  setupApp(app);
  await app.listen(0, '127.0.0.1');
  return app;
}

/** Creates a console account through Better Auth, as the setup and /api/users do; returns its id. */
export async function createUser(
  app: INestApplication,
  email: string,
  password: string,
  role: Role,
): Promise<string> {
  const { user } = await app.get<Auth>(AUTH).api.createUser({
    body: { name: email, email, password, role },
  });
  return user.id;
}

/**
 * Signs in server-side and returns the session cookie for later requests. HTTP sign-ins are
 * rate-limited (3 per 10 s per address), so only the sign-in tests go through HTTP.
 */
export async function login(
  app: INestApplication,
  email: string,
  password: string,
): Promise<string> {
  const { headers } = await app.get<Auth>(AUTH).api.signInEmail({
    body: { email, password },
    returnHeaders: true,
  });
  return headers.get('set-cookie')!.split(';')[0]!;
}

/** Same-origin headers a browser sends with a mutation. */
export function sameOrigin(app: INestApplication): Record<string, string> {
  const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
  return { Origin: `http://127.0.0.1:${port}` };
}

export interface DeviceCredentials {
  deviceId: string;
  password: string;
}

/** The token inside a console install command. */
export async function enrollmentToken(
  app: INestApplication,
  cookie: string,
): Promise<string> {
  const response = await request(app.getHttpServer() as Server)
    .post('/api/enrollment-tokens')
    .set('Cookie', cookie)
    .expect(201);
  return /echo '([\w-]+)' \| sudo/.exec(
    (response.body as EnrollmentCommand).command,
  )![1]!;
}

/** What the agent's installer sends; returns the pending device's broker credentials. */
export async function enroll(
  app: INestApplication,
  token: string,
  deviceId: string = randomUUID(),
  hardware?: Hardware,
): Promise<DeviceCredentials> {
  const response = await request(app.getHttpServer() as Server)
    .post('/api/enrollments')
    .send({
      token,
      deviceId,
      hostname: `tc-${deviceId.slice(0, 8)}`,
      osName: 'Ubuntu 26.04 LTS',
      addresses: ['192.0.2.10'],
      agentVersion: '0.1.0',
      hardware,
    })
    .expect(201);
  const { password } = response.body as EnrollmentCredentials;
  return { deviceId, password };
}

/** Sets a device's lifecycle as an admin does in the console (approve, reject, revoke, remove, reassociate). */
export function setEnrollment(
  app: INestApplication,
  cookie: string,
  deviceId: string,
  enrollment: 'registered' | 'rejected' | 'revoked' | 'removed',
  replaces?: string,
) {
  return request(app.getHttpServer() as Server)
    .patch(`/api/devices/${deviceId}`)
    .set('Cookie', cookie)
    .send({ enrollment, replaces });
}
