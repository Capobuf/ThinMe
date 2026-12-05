import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { admin } from 'better-auth/plugins';
import { createAccessControl } from 'better-auth/plugins/access';
import { adminAc, defaultStatements } from 'better-auth/plugins/admin/access';
import { requiredEnv } from '../env.js';
import type { PrismaClient } from '../generated/prisma/client.js';

/** Set by the server from the TCP peer address, never taken from the client (see setupApp). */
export const CLIENT_IP_HEADER = 'x-thinme-client-ip';

// User management goes through /api/users, which adds ThinMe's rules (last admin, session revocation, audit).
// Server-side auth.api calls still reach these endpoints: disabledPaths only applies to HTTP requests.
const ADMIN_HTTP_PATHS = [
  '/admin/create-user',
  '/admin/list-users',
  '/admin/get-user',
  '/admin/set-role',
  '/admin/set-user-password',
  '/admin/update-user',
  '/admin/ban-user',
  '/admin/unban-user',
  '/admin/list-user-sessions',
  '/admin/revoke-user-session',
  '/admin/revoke-user-sessions',
  '/admin/impersonate-user',
  '/admin/stop-impersonating',
  '/admin/remove-user',
  '/admin/has-permission',
];

const ac = createAccessControl(defaultStatements);

function secureCookies(): boolean {
  const value = requiredEnv('SECURE_COOKIES');
  if (value !== 'true' && value !== 'false') {
    throw new Error('SECURE_COOKIES must be "true" or "false"');
  }
  return value === 'true';
}

export function createAuth(prisma: PrismaClient) {
  return betterAuth({
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
    // Signs session cookies; changing it ends every session.
    secret: requiredEnv('BETTER_AUTH_SECRET'),
    emailAndPassword: { enabled: true, disableSignUp: true },
    session: { expiresIn: 12 * 60 * 60, updateAge: 60 * 60 },
    // The console is reached by IP or by name, over HTTP or through an HTTPS proxy that keeps Host:
    // only requests from the address they were sent to are trusted.
    trustedOrigins: (request) => {
      const host = request?.headers.get('host');
      return host ? [`http://${host}`, `https://${host}`] : [];
    },
    rateLimit: { enabled: true },
    disabledPaths: [...ADMIN_HTTP_PATHS, '/update-user'],
    advanced: {
      // Better Auth skips the origin check when it detects a test run: keep it on everywhere.
      disableOriginCheck: false,
      cookiePrefix: 'thinme',
      useSecureCookies: secureCookies(),
      defaultCookieAttributes: { sameSite: 'strict' },
      database: { generateId: 'uuid' },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    plugins: [
      admin({
        ac,
        roles: {
          admin: adminAc,
          technician: ac.newRole({}),
          viewer: ac.newRole({}),
        },
        defaultRole: 'viewer',
        adminRoles: ['admin'],
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthSession = Auth['$Infer']['Session'];

/** Nest injection token of the Better Auth instance. */
export const AUTH = Symbol('AUTH');
