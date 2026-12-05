import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma.service.js';
import type { ConfigValues } from './config-schema.js';
import {
  type GroupNode,
  type ProfileNode,
  type Resolution,
  resolve,
} from './resolver.js';

/** The company root, created by the migration. */
export const ROOT_GROUP_ID = '00000000-0000-4000-8000-000000000000';

export type Db = PrismaService | Prisma.TransactionClient;

export interface Tree {
  /** Settings.configRevision when the tree was read. */
  revision: number;
  groups: Map<string, GroupNode>;
  profiles: Map<string, ProfileNode>;
  /** Password hashes of each profile, kept apart from what the console sees. */
  passwords: Map<string, Passwords>;
}

export interface Passwords {
  admin: string | null;
  user: string | null;
}

/** Groups and profiles as the resolver wants them; the root takes the company name. */
export async function loadTree(db: Db): Promise<Tree> {
  const settings = await db.settings.findUniqueOrThrow({ where: { id: 1 } });
  const groups = await db.group.findMany({ orderBy: { name: 'asc' } });
  const profiles = await db.profile.findMany();
  return {
    revision: settings.configRevision,
    groups: new Map(
      groups.map((group) => [
        group.id,
        {
          id: group.id,
          parentId: group.parentId,
          name:
            group.id === ROOT_GROUP_ID
              ? (settings.companyName ?? 'Azienda')
              : group.name,
          policyMode: group.policyMode,
          profileId: group.profileId,
          overrides: group.overrides as ConfigValues,
        },
      ]),
    ),
    profiles: new Map(
      profiles.map((profile) => [
        profile.id,
        {
          id: profile.id,
          name: profile.name,
          config: profile.config as ConfigValues,
        },
      ]),
    ),
    passwords: new Map(
      profiles.map((profile) => [
        profile.id,
        { admin: profile.adminPasswordHash, user: profile.userPasswordHash },
      ]),
    ),
  };
}

export function resolveDevice(
  tree: Tree,
  device: { id: string; name: string; groupId: string; overrides: unknown },
): Resolution | null {
  return resolve(tree.groups, tree.profiles, device.groupId, {
    type: 'device',
    id: device.id,
    name: device.name,
    overrides: device.overrides as ConfigValues,
  });
}
