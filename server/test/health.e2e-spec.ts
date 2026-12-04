import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { MqttService } from '../src/mqtt.service.js';

async function startApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();
  return app;
}

describe('GET /api/health', () => {
  const brokerUrl = process.env.MQTT_URL;

  afterEach(() => {
    process.env.MQTT_URL = brokerUrl;
  });

  it('reports database and broker up', async () => {
    const app = await startApp();
    try {
      await vi.waitFor(
        () => expect(app.get(MqttService).connected).toBe(true),
        { timeout: 5_000 },
      );
      await request(app.getHttpServer())
        .get('/api/health')
        .expect(200, { status: 'ok', database: 'up', broker: 'up' });
    } finally {
      await app.close();
    }
  });

  it('returns 503 when the broker is unreachable', async () => {
    process.env.MQTT_URL = 'mqtt://127.0.0.1:1';
    const app = await startApp();
    try {
      await request(app.getHttpServer())
        .get('/api/health')
        .expect(503, { status: 'error', database: 'up', broker: 'down' });
    } finally {
      await app.close();
    }
  });
});
