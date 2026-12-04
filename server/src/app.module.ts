import { Module, type NestApplicationOptions } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth/auth.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import { DevicesController } from './devices/devices.controller.js';
import { DevicesService } from './devices/devices.service.js';
import { HealthController } from './health/health.controller.js';
import { MqttService } from './mqtt.service.js';
import { PrismaService } from './prisma.service.js';

@Module({
  controllers: [HealthController, AuthController, DevicesController],
  providers: [
    PrismaService,
    MqttService,
    AuthService,
    DevicesService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}

// Open SSE streams would otherwise keep a stopping server (and a dev restart) alive forever.
export const APP_OPTIONS: NestApplicationOptions = {
  forceCloseConnections: true,
};
