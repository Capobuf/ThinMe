import { NestFactory } from '@nestjs/core';
import { APP_OPTIONS, AppModule } from './app.module.js';
import { requiredEnv } from './env.js';

const app = await NestFactory.create(AppModule, APP_OPTIONS);
app.setGlobalPrefix('api');
app.enableShutdownHooks();
await app.listen(requiredEnv('PORT'));
