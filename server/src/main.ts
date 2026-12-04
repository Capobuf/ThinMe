import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { requiredEnv } from './env.js';

const app = await NestFactory.create(AppModule);
app.setGlobalPrefix('api');
app.enableShutdownHooks();
await app.listen(requiredEnv('PORT'));
