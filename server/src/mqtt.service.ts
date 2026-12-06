import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import mqtt, { type IConnackPacket } from 'mqtt';
import { requiredEnv } from './env.js';

/**
 * How long the broker keeps the server's session while it is away (SPEC 12.6): answers published meanwhile wait
 * for it. Past this, or when the broker lost the session, ActivitiesService.recover() asks the agents.
 */
const SESSION_EXPIRY_S = 3600;

@Injectable()
export class MqttService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MqttService.name);
  // Connected only at bootstrap, so other providers can attach their listeners first.
  readonly client = mqtt.connect(requiredEnv('MQTT_URL'), {
    protocolVersion: 5,
    // One stable id per server installation: a second process with the same id takes the session over.
    clientId: requiredEnv('MQTT_CLIENT_ID'),
    clean: false,
    properties: { sessionExpiryInterval: SESSION_EXPIRY_S },
    username: requiredEnv('MQTT_USERNAME'),
    password: requiredEnv('MQTT_PASSWORD'),
    manualConnect: true,
    resubscribe: false,
  });

  constructor() {
    this.client.on('connect', ({ sessionPresent }: IConnackPacket) =>
      this.logger.log(
        `Connected to MQTT broker, ${sessionPresent ? 'session resumed' : 'new session'}`,
      ),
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
