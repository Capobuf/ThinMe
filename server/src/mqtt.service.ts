import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import mqtt, { type MqttClient } from 'mqtt';
import { requiredEnv } from './env.js';

@Injectable()
export class MqttService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MqttService.name);
  private client?: MqttClient;

  onModuleInit(): void {
    const client = mqtt.connect(requiredEnv('MQTT_URL'), {
      protocolVersion: 5,
    });
    client.on('connect', () => this.logger.log('Connected to MQTT broker'));
    client.on('offline', () => this.logger.warn('MQTT broker offline'));
    client.on('error', (error) =>
      this.logger.error(`MQTT error: ${error.message}`),
    );
    this.client = client;
  }

  get connected(): boolean {
    return this.client?.connected ?? false;
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.endAsync();
  }
}
