import { createHash, randomBytes } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../prisma.service.js';
import type { SessionUser } from './auth.types.js';
import { hashPassword, verifyPassword } from './password.js';

export const SESSION_COOKIE = 'thinme_session';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
// Unknown usernames cost the same time as wrong passwords.
const UNKNOWN_USER_HASH = await hashPassword(randomBytes(16).toString('hex'));

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function sessionToken(request: Request): string | undefined {
  const prefix = `${SESSION_COOKIE}=`;
  return request.headers.cookie
    ?.split(/;\s*/)
    .find((cookie) => cookie.startsWith(prefix))
    ?.slice(prefix.length);
}

const sessionId = (token: string) =>
  createHash('sha256').update(token).digest('hex');

@Injectable()
export class AuthService {
  // Kept in memory: the server runs as a single process.
  private readonly failures = new Map<
    string,
    { count: number; since: number }
  >();

  constructor(private readonly prisma: PrismaService) {}

  async login(
    username: string,
    password: string,
  ): Promise<{ token: string; user: SessionUser }> {
    const key = normalizeUsername(username);
    const now = Date.now();
    for (const [name, { since }] of this.failures) {
      if (now - since > LOCKOUT_MS) this.failures.delete(name);
    }
    // Counted before the slow password check, so parallel attempts cannot all pass.
    const failure = this.failures.get(key) ?? { count: 0, since: now };
    if (failure.count >= MAX_FAILURES) {
      throw new HttpException(
        'Troppi tentativi falliti: riprova tra qualche minuto.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    failure.count++;
    this.failures.set(key, failure);
    const user = await this.prisma.user.findUnique({
      where: { username: key },
    });
    const valid = await verifyPassword(
      password,
      user?.passwordHash ?? UNKNOWN_USER_HASH,
    );
    if (!user || !valid) {
      if (!user && (await this.prisma.user.count()) === 0) {
        throw new UnauthorizedException(
          "Nessun amministratore configurato: crealo dall'host con il comando indicato nel README.",
        );
      }
      throw new UnauthorizedException('Username o password non validi.');
    }
    this.failures.delete(key);
    const token = randomBytes(32).toString('base64url');
    await this.prisma.$transaction([
      this.prisma.session.deleteMany({
        where: { expiresAt: { lt: new Date() } },
      }),
      this.prisma.session.create({
        data: {
          id: sessionId(token),
          userId: user.id,
          expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        },
      }),
    ]);
    return { token, user: toSessionUser(user) };
  }

  async logout(token: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId(token) } });
  }

  async userForToken(token: string | undefined): Promise<SessionUser | null> {
    if (!token) return null;
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId(token) },
      include: { user: true },
    });
    return session && session.expiresAt > new Date()
      ? toSessionUser(session.user)
      : null;
  }
}

function toSessionUser(user: SessionUser): SessionUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
  };
}
