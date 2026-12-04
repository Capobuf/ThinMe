import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { requiredEnv } from './env.js';
import { PrismaClient } from './generated/prisma/client.js';

// Disconnects in the last shutdown phase, after providers have finished their pending writes.
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnApplicationShutdown
{
  constructor() {
    super({
      adapter: new PrismaPg({
        connectionString: requiredEnv('DATABASE_URL'),
        connectionTimeoutMillis: 5_000,
      }),
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
