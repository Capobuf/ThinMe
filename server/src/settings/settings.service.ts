import { createHash, randomBytes } from 'node:crypto';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { AUTH, type Auth } from '../auth/auth.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma.service.js';
import type { GeneralSettingsDto, SetupDto } from './settings.dto.js';
import type { GeneralSettings } from './settings.types.js';

const SETUP_TOKEN_TTL_MS = 60 * 60 * 1000;
const hash = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/** Host command: a new one-time setup token, valid for an hour; null once setup is done. */
export async function createSetupToken(
  prisma: PrismaClient,
): Promise<string | null> {
  const token = randomBytes(24).toString('base64url');
  const { count } = await prisma.settings.updateMany({
    where: { id: 1, setupCompletedAt: null },
    data: {
      setupTokenHash: hash(token),
      setupTokenExpiresAt: new Date(Date.now() + SETUP_TOKEN_TTL_MS),
    },
  });
  return count === 1 ? token : null;
}

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  async setupRequired(): Promise<boolean> {
    const settings = await this.prisma.settings.findUniqueOrThrow({
      where: { id: 1 },
    });
    return settings.setupCompletedAt === null;
  }

  /** Completes the one-time setup: instance settings and the first administrator. */
  async setup(dto: SetupDto): Promise<void> {
    // Claimed atomically: of two concurrent requests with the token only one gets past this point.
    const { count } = await this.prisma.settings.updateMany({
      where: {
        id: 1,
        setupCompletedAt: null,
        setupTokenHash: hash(dto.token),
        setupTokenExpiresAt: { gt: new Date() },
      },
      data: { setupCompletedAt: new Date() },
    });
    if (count === 0) {
      throw new ForbiddenException(
        "Setup già completato oppure token non valido o scaduto: generane uno nuovo dall'host.",
      );
    }
    let userId: string;
    try {
      // Server-side call without a session: the admin plugin allows it (there is no admin yet).
      const { user } = await this.auth.api.createUser({
        body: {
          name: dto.name,
          email: dto.email,
          password: dto.password,
          role: 'admin',
        },
      });
      userId = user.id;
    } catch (error) {
      // No admin was created: the same token can be used again once the input is fixed.
      await this.prisma.settings.update({
        where: { id: 1 },
        data: { setupCompletedAt: null },
      });
      throw error;
    }
    await this.prisma.$transaction([
      this.prisma.settings.update({
        where: { id: 1 },
        data: {
          companyName: dto.companyName,
          managerUrl: dto.managerUrl,
          setupTokenHash: null,
          setupTokenExpiresAt: null,
        },
      }),
      this.prisma.auditEvent.create({
        data: { action: 'setup.complete', targetId: userId },
      }),
    ]);
  }

  async general(): Promise<GeneralSettings> {
    const { companyName, managerUrl } =
      await this.prisma.settings.findUniqueOrThrow({ where: { id: 1 } });
    return { id: 'general', companyName, managerUrl };
  }

  async updateGeneral(
    actorId: string,
    dto: GeneralSettingsDto,
  ): Promise<GeneralSettings> {
    await this.prisma.$transaction([
      this.prisma.settings.update({ where: { id: 1 }, data: dto }),
      this.prisma.auditEvent.create({
        data: { actorId, action: 'settings.update' },
      }),
    ]);
    return this.general();
  }
}
