import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { APP_OPTIONS, AppModule, setupApp } from './app.module.js';
import { requiredEnv } from './env.js';

const app = await NestFactory.create<NestExpressApplication>(
  AppModule,
  APP_OPTIONS,
);
setupApp(app);
app.enableShutdownHooks();
await app.listen(requiredEnv('PORT'));
