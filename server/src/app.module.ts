import {
  BadRequestException,
  Module,
  type NestApplicationOptions,
  ValidationPipe,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { toNodeHandler } from 'better-auth/node';
import type { Request, Response } from 'express';
import { AUTH, type Auth, CLIENT_IP_HEADER, createAuth } from './auth/auth.js';
import { AuthErrorFilter } from './auth/auth-error.filter.js';
import { AuthGuard } from './auth/auth.guard.js';
import { ActivitiesController } from './activities/activities.controller.js';
import { ActivitiesService } from './activities/activities.service.js';
import { ConfigController } from './config/config.controller.js';
import { ConfigService } from './config/config.service.js';
import { AssistTunnel } from './devices/assist-tunnel.js';
import { DevicesController } from './devices/devices.controller.js';
import { DevicesService } from './devices/devices.service.js';
import { EnrollmentService } from './devices/enrollment.service.js';
import { requiredEnv } from './env.js';
import { ConsoleEvents } from './events.js';
import { HealthController } from './health/health.controller.js';
import { MqttService } from './mqtt.service.js';
import { PrismaService } from './prisma.service.js';
import { SettingsController } from './settings/settings.controller.js';
import { SettingsService } from './settings/settings.service.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';

// Shown inline next to the field (Italian UI); the console checks the exact limits before sending.
const FIELD_ERROR_MESSAGES: Record<string, string> = {
  isEmail: 'Indirizzo email non valido.',
  isUrl: 'Indirizzo non valido: usa http:// o https://.',
  length: 'Lunghezza non consentita.',
  maxLength: 'Testo troppo lungo.',
  isIn: 'Valore non consentito.',
  isUuid: 'Identificativo non valido.',
  isObject: 'Valore non valido.',
  whitelistValidation: 'Campo non previsto.',
};

@Module({
  controllers: [
    HealthController,
    SettingsController,
    UsersController,
    DevicesController,
    ConfigController,
    ActivitiesController,
  ],
  providers: [
    PrismaService,
    MqttService,
    ConsoleEvents,
    ActivitiesService,
    AssistTunnel,
    DevicesService,
    ConfigService,
    EnrollmentService,
    SettingsService,
    UsersService,
    {
      provide: AUTH,
      useFactory: (prisma: PrismaService) => createAuth(prisma),
      inject: [PrismaService],
    },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: AuthErrorFilter },
  ],
})
export class AppModule {}

export const APP_OPTIONS: NestApplicationOptions = {
  // Open SSE streams would otherwise keep a stopping server (and a dev restart) alive forever.
  forceCloseConnections: true,
  // Better Auth reads its own request bodies: Nest's JSON parser is added after its route (setupApp).
  bodyParser: false,
};

/** Wiring shared by main.ts and the tests. */
export function setupApp(app: NestExpressApplication): void {
  app.setGlobalPrefix('api');
  // Behind a reverse proxy (TLS, or Vite in dev) the client address comes from X-Forwarded-For,
  // trusted only for the hops TRUST_PROXY names (Express syntax: hop count, address or subnet).
  const trustProxy = process.env.TRUST_PROXY;
  if (trustProxy) {
    app.set(
      'trust proxy',
      /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy,
    );
  }
  // The agent installer and package (agent/package.sh): public, the console's command checks their hashes.
  app.useStaticAssets(requiredEnv('AGENT_DIST_DIR'), {
    prefix: '/api/agent/',
    index: false,
  });
  const auth = toNodeHandler(app.get<Auth>(AUTH));
  app
    .getHttpAdapter()
    .getInstance()
    .all('/api/auth/*splat', (request: Request, response: Response) => {
      // Rate limits key on this: the TCP peer (or the proxy trusted by Express), never a client header.
      request.headers[CLIENT_IP_HEADER] = request.ip;
      // Better Auth builds the request URL from this header; behind a chain of proxies it is a list.
      request.headers['x-forwarded-proto'] = request.protocol;
      return auth(request, response);
    });
  app.useBodyParser('json');
  // Images for the configuration (POST /api/assets); the console checks type and size before sending.
  app.useBodyParser('raw', { type: ['image/png', 'image/jpeg'], limit: '5mb' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) =>
        new BadRequestException({
          statusCode: 400,
          message: 'Dati non validi.',
          errors: Object.fromEntries(
            errors.map((error) => [
              error.property,
              Object.keys(error.constraints ?? {}).map(
                (constraint) =>
                  FIELD_ERROR_MESSAGES[constraint] ?? 'Valore non valido.',
              ),
            ]),
          ),
        }),
    }),
  );
  SwaggerModule.setup(
    'api/docs',
    app,
    () =>
      SwaggerModule.createDocument(
        app,
        new DocumentBuilder()
          .setTitle('ThinMe API')
          .setDescription(
            'API della console. Login, logout, sessione e cambio password sono le route di Better Auth sotto /api/auth.',
          )
          .setVersion('1')
          .build(),
      ),
    { jsonDocumentUrl: 'api/openapi.json' },
  );
}
