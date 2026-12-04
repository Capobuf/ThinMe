import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import mqtt from 'mqtt';
import { requiredEnv } from './env.js';

@Injectable()
export class MqttService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MqttService.name);
  // Connected only at bootstrap, so other providers can attach their listeners first.
  readonly client = mqtt.connect(requiredEnv('MQTT_URL'), {
    protocolVersion: 5,
    username: requiredEnv('MQTT_USERNAME'),
    password: requiredEnv('MQTT_PASSWORD'),
    manualConnect: true,
    resubscribe: false,
  });

  constructor() {
    this.client.on('connect', () =>
      this.logger.log('Connected to MQTT broker'),
    );
    this.client.on('offline', () => this.logger.warn('MQTT broker offline'));
    this.client.on('error', (error) =>
      this.logger.error(`MQTT error: ${error.message}`),
    );
  }

  get connected(): boolean {
    return this.client.connected;
  }

  onApplicationBootstrap(): void {
    this.client.connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.endAsync();
  }
}
