import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { MqttService } from './mqtt.service.js';
import { PrismaService } from './prisma.service.js';

@Module({
  controllers: [HealthController],
  providers: [PrismaService, MqttService],
})
export class AppModule {}
