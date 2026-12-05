import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '../auth/roles.js';
import { AUTH, type Auth } from '../auth/auth.js';
import type { User } from '../generated/prisma/client.js';
import { page } from '../list-query.js';
import { PrismaService } from '../prisma.service.js';
import type {
  CreateUserDto,
  ListUsersQuery,
  UpdateUserDto,
} from './users.dto.js';
import type { UserSummary } from './users.types.js';

// Arbitrary but fixed key of the PostgreSQL advisory lock that serializes changes to the set of active admins.
const ADMIN_LOCK = 7_101_001;

function toSummary(user: User): UserSummary {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role as Role,
    active: !user.banned,
    createdAt: user.createdAt.toISOString(),
  };
}

/**
 * Console accounts. Every write is a Better Auth admin call made with the caller's session headers, so
 * Better Auth checks the caller's permissions too; this service adds the ThinMe rules on top.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  async list(
    query: ListUsersQuery,
  ): Promise<{ total: number; users: UserSummary[] }> {
    const where = query.q
      ? {
          OR: [
            { name: { contains: query.q, mode: 'insensitive' as const } },
            { email: { contains: query.q, mode: 'insensitive' as const } },
          ],
        }
      : {};
    const [total, users] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: [{ [query._sort]: query._order }, { id: 'asc' }],
        ...page(query),
      }),
    ]);
    return { total, users: users.map(toSummary) };
  }

  async get(id: string): Promise<UserSummary> {
    return toSummary(await this.find(id));
  }

  async create(
    actorId: string,
    headers: Headers,
    dto: CreateUserDto,
  ): Promise<UserSummary> {
    const { user } = await this.auth.api.createUser({ headers, body: dto });
    await this.audit(actorId, 'user.create', user.id);
    return this.get(user.id);
  }

  async update(
    actorId: string,
    headers: Headers,
    id: string,
    dto: UpdateUserDto,
  ): Promise<UserSummary> {
    const user = await this.find(id);
    const apply = async () => {
      if (dto.name !== undefined && dto.name !== user.name) {
        await this.auth.api.adminUpdateUser({
          headers,
          body: { userId: id, data: { name: dto.name } },
        });
        await this.audit(actorId, 'user.update', id);
      }
      if (dto.role !== undefined && dto.role !== user.role) {
        await this.auth.api.setRole({
          headers,
          body: { userId: id, role: dto.role },
        });
        // A role change takes effect at once: the user signs in again with the new role. Not through
        // auth.api: an admin who just gave up their own role may no longer call the admin endpoints.
        const { internalAdapter } = await this.auth.$context;
        await internalAdapter.deleteUserSessions(id);
        await this.audit(actorId, 'user.role', id);
      }
      if (dto.active === false && !user.banned) {
        // Better Auth's ban ends every session of the user.
        await this.auth.api.banUser({
          headers,
          body: { userId: id, banReason: 'Disattivato da un amministratore' },
        });
        await this.audit(actorId, 'user.deactivate', id);
      }
      if (dto.active === true && user.banned) {
        await this.auth.api.unbanUser({ headers, body: { userId: id } });
        await this.audit(actorId, 'user.activate', id);
      }
    };
    const losesAdmin =
      user.role === 'admin' &&
      !user.banned &&
      ((dto.role !== undefined && dto.role !== 'admin') ||
        dto.active === false);
    await (losesAdmin ? this.withAnotherActiveAdmin(id, apply) : apply());
    return this.get(id);
  }

  async resetPassword(
    actorId: string,
    headers: Headers,
    id: string,
    password: string,
  ): Promise<void> {
    await this.find(id);
    await this.auth.api.setUserPassword({
      headers,
      body: { userId: id, newPassword: password },
    });
    await this.auth.api.revokeUserSessions({ headers, body: { userId: id } });
    await this.audit(actorId, 'user.password_reset', id);
  }

  /**
   * Runs a change that takes admin rights away from `targetId` only if another active admin remains.
   * The advisory lock is held until the change has been written, so two concurrent requests cannot
   * each remove a different "other" admin.
   */
  private async withAnotherActiveAdmin(
    targetId: string,
    change: () => Promise<void>,
  ): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_LOCK})`;
        const others = await tx.user.count({
          where: { role: 'admin', banned: false, id: { not: targetId } },
        });
        if (others === 0) {
          throw new ConflictException(
            'Deve restare almeno un amministratore attivo.',
          );
        }
        // Better Auth writes through its own connection and commits before the lock is released.
        await change();
      },
      { timeout: 30_000 },
    );
  }

  private async find(id: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('Utente non trovato.');
    return user;
  }

  private async audit(
    actorId: string,
    action: string,
    targetId: string,
  ): Promise<void> {
    await this.prisma.auditEvent.create({
      data: { actorId, action, targetId },
    });
  }
}
