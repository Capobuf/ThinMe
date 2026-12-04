import {
  Controller,
  Get,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Public } from '../auth/auth.guard.js';
import { MqttService } from '../mqtt.service.js';
import { PrismaService } from '../prisma.service.js';
import type { ComponentStatus, HealthResponse } from './health.types.js';

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mqtt: MqttService,
  ) {}

  @Public()
  @Get()
  async check(): Promise<HealthResponse> {
    const database = await this.databaseStatus();
    const broker: ComponentStatus = this.mqtt.connected ? 'up' : 'down';
    const ok = database === 'up' && broker === 'up';
    const body: HealthResponse = {
      status: ok ? 'ok' : 'error',
      database,
      broker,
    };
    if (!ok) {
      throw new ServiceUnavailableException(body);
    }
    return body;
  }

  private async databaseStatus(): Promise<ComponentStatus> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return 'up';
    } catch (error) {
      this.logger.error(`Database check failed: ${String(error)}`);
      return 'down';
    }
  }
}
