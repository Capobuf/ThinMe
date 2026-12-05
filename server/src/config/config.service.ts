import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigureDeviceDto } from '../devices/devices.dto.js';
import { DevicesService } from '../devices/devices.service.js';
import type { Device, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma.service.js';
import type {
  CreateGroupDto,
  CreateProfileDto,
  GroupPolicyDto,
  UpdateGroupDto,
  UpdateProfileDto,
} from './config.dto.js';
import {
  type ConfigValues,
  validateConfig,
  validateValues,
} from './config-schema.js';
import type {
  Configuration,
  DeviceImpact,
  GroupSummary,
  Preview,
  ProfileSummary,
} from './config.types.js';
import { plainValues, type Resolution, resolve } from './resolver.js';
import {
  type Db,
  loadTree,
  resolveDevice,
  ROOT_GROUP_ID,
  type Tree,
} from './tree.js';

// Arbitrary but fixed key of the PostgreSQL advisory lock that serializes changes to the tree.
const CONFIG_LOCK = 7_101_002;

type Tx = Prisma.TransactionClient;
interface State {
  tree: Tree;
  /** Registered devices: the ones that get a configuration. */
  devices: Device[];
}
interface Change {
  actorId: string;
  action: string;
  targetId?: string;
  /** The change can alter effective configurations: saving it takes the revision of its preview. */
  previewed?: boolean;
  revision?: number;
  dryRun?: boolean;
}

class DryRun {
  constructor(readonly preview: Preview) {}
}

const invalid = (
  errors: Record<string, string>,
  message = 'Dati non validi.',
) =>
  new BadRequestException({
    statusCode: 400,
    message,
    errors: Object.fromEntries(
      Object.entries(errors).map(([key, error]) => [key, [error]]),
    ),
  });

function checkValues(
  values: Record<string, unknown>,
  complete: boolean,
): asserts values is ConfigValues {
  const errors = validateValues(values, complete);
  if (Object.keys(errors).length > 0) throw invalid(errors);
}

const ref = (node?: { id: string; name: string }) =>
  node ? { id: node.id, name: node.name } : null;

/**
 * Groups, profiles, overrides and device placement (SPEC 03, 12.2). Every change runs alone, in one
 * transaction: it is applied, the whole tree is resolved and validated again, and each device whose
 * effective configuration changed gets a new desired revision. A preview is the same change, rolled back.
 */
@Injectable()
export class ConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: DevicesService,
  ) {}

  async listGroups(): Promise<GroupSummary[]> {
    const tree = await loadTree(this.prisma);
    return [...tree.groups.values()].map((group) => ({
      ...group,
      profile: ref(resolve(tree.groups, tree.profiles, group.id)?.profile),
    }));
  }

  async createGroup(actorId: string, dto: CreateGroupDto): Promise<void> {
    await this.change({ actorId, action: 'group.create' }, async (tx, tree) => {
      this.checkPlace(tree, dto.parentId, dto.name);
      await tx.group.create({ data: dto });
    });
  }

  updateGroup(
    actorId: string,
    id: string,
    { revision, ...dto }: UpdateGroupDto,
    dryRun: boolean,
  ): Promise<Preview> {
    const { name, parentId, policyMode, profileId, overrides } = dto;
    const affectsConfig =
      parentId !== undefined ||
      policyMode !== undefined ||
      overrides !== undefined;
    return this.change(
      {
        actorId,
        action: 'group.update',
        targetId: id,
        previewed: affectsConfig,
        revision,
        dryRun,
      },
      async (tx, tree) => {
        const group = tree.groups.get(id);
        if (!group) throw new NotFoundException('Gruppo non trovato.');
        if (id === ROOT_GROUP_ID && (name !== undefined || parentId)) {
          throw new ConflictException(
            "La radice è l'azienda: non si sposta e prende il nome da Impostazioni › Generali.",
          );
        }
        if (name !== undefined || parentId) {
          this.checkPlace(
            tree,
            parentId ?? group.parentId!,
            name ?? group.name,
            id,
          );
        }
        if (policyMode) this.checkPolicy(tree, id, dto);
        if (overrides) checkValues(overrides, false);
        await tx.group.update({
          where: { id },
          data: {
            name,
            parentId,
            overrides,
            ...(policyMode && {
              policyMode,
              profileId: policyMode === 'ASSIGN' ? profileId : null,
            }),
          },
        });
      },
    );
  }

  async deleteGroup(actorId: string, id: string): Promise<void> {
    await this.change(
      { actorId, action: 'group.delete', targetId: id },
      async (tx, tree) => {
        if (!tree.groups.has(id)) {
          throw new NotFoundException('Gruppo non trovato.');
        }
        const used =
          id === ROOT_GROUP_ID ||
          [...tree.groups.values()].some((group) => group.parentId === id) ||
          (await tx.device.count({ where: { groupId: id } })) > 0;
        if (used) {
          throw new ConflictException(
            id === ROOT_GROUP_ID
              ? "La radice è l'azienda: non si elimina."
              : 'Il gruppo contiene sottogruppi o dispositivi: spostali prima di eliminarlo.',
          );
        }
        await tx.group.delete({ where: { id } });
      },
    );
  }

  /** `draft`: the inherited values the group would have with another policy, before saving it. */
  async groupConfiguration(
    id: string,
    draft: GroupPolicyDto,
  ): Promise<Configuration> {
    const tree = await loadTree(this.prisma);
    const group = tree.groups.get(id);
    if (!group) throw new NotFoundException('Gruppo non trovato.');
    if (draft.policyMode) this.checkPolicy(tree, id, draft);
    tree.groups.set(id, {
      ...group,
      overrides: {},
      ...(draft.policyMode && {
        policyMode: draft.policyMode,
        profileId: draft.profileId ?? null,
      }),
    });
    return configuration(
      tree.revision,
      group.overrides,
      resolve(tree.groups, tree.profiles, id),
    );
  }

  async listProfiles(): Promise<ProfileSummary[]> {
    const { tree, devices } = await this.load(this.prisma);
    const profiles = await this.prisma.profile.findMany({
      orderBy: { name: 'asc' },
    });
    const used = devices.map((device) => resolveDevice(tree, device)?.profile);
    return profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      description: profile.description,
      config: profile.config as ConfigValues,
      groupCount: [...tree.groups.values()].filter(
        (group) => group.profileId === profile.id,
      ).length,
      deviceCount: used.filter((p) => p?.id === profile.id).length,
      updatedAt: profile.updatedAt.toISOString(),
    }));
  }

  async getProfile(id: string): Promise<ProfileSummary> {
    const profile = (await this.listProfiles()).find((p) => p.id === id);
    if (!profile) throw new NotFoundException('Profilo non trovato.');
    return profile;
  }

  async createProfile(actorId: string, dto: CreateProfileDto): Promise<string> {
    const { config } = dto;
    checkValues(config, true);
    let id = '';
    await this.change({ actorId, action: 'profile.create' }, async (tx) => {
      await this.checkProfileName(tx, dto.name);
      const errors = validateConfig(config);
      if (Object.keys(errors).length > 0) throw invalid(errors);
      ({ id } = await tx.profile.create({
        data: { name: dto.name, description: dto.description, config },
      }));
    });
    return id;
  }

  updateProfile(
    actorId: string,
    id: string,
    { revision, ...dto }: UpdateProfileDto,
    dryRun: boolean,
  ): Promise<Preview> {
    const { config } = dto;
    if (config) checkValues(config, true);
    return this.change(
      {
        actorId,
        action: 'profile.update',
        targetId: id,
        previewed: !!config,
        revision,
        dryRun,
      },
      async (tx, tree) => {
        const profile = tree.profiles.get(id);
        if (!profile) throw new NotFoundException('Profilo non trovato.');
        if (dto.name !== undefined && dto.name !== profile.name) {
          await this.checkProfileName(tx, dto.name);
        }
        if (config) {
          const errors = validateConfig(config);
          if (Object.keys(errors).length > 0) throw invalid(errors);
        }
        await tx.profile.update({ where: { id }, data: { ...dto, config } });
      },
    );
  }

  async deleteProfile(actorId: string, id: string): Promise<void> {
    await this.change(
      { actorId, action: 'profile.delete', targetId: id },
      async (tx, tree) => {
        if (!tree.profiles.has(id)) {
          throw new NotFoundException('Profilo non trovato.');
        }
        if ([...tree.groups.values()].some((g) => g.profileId === id)) {
          throw new ConflictException(
            'Il profilo è assegnato ad almeno un gruppo: assegna prima un altro profilo a quei gruppi.',
          );
        }
        await tx.profile.delete({ where: { id } });
      },
    );
  }

  async deviceConfiguration(id: string): Promise<Configuration> {
    const tree = await loadTree(this.prisma);
    const device = await this.prisma.device.findUnique({ where: { id } });
    if (!device) throw new NotFoundException('Dispositivo non trovato.');
    return configuration(
      tree.revision,
      device.overrides as ConfigValues,
      resolve(tree.groups, tree.profiles, device.groupId),
    );
  }

  /** Moves a device or replaces its overrides. Nothing is sent to the device here. */
  configureDevice(
    actorId: string,
    id: string,
    { revision, groupId, overrides }: ConfigureDeviceDto,
    dryRun: boolean,
  ): Promise<Preview> {
    if (overrides) checkValues(overrides, false);
    return this.change(
      {
        actorId,
        action: 'device.configure',
        targetId: id,
        previewed: true,
        revision,
        dryRun,
      },
      async (tx, tree) => {
        if (groupId && !tree.groups.has(groupId)) {
          throw invalid({ groupId: 'Gruppo non trovato.' });
        }
        // Any device can move, also a revoked one: otherwise its group could never be emptied.
        const { count } = await tx.device.updateMany({
          where: { id },
          data: { groupId, overrides },
        });
        if (count === 0)
          throw new NotFoundException('Dispositivo non trovato.');
      },
    );
  }

  /** Gives a newly registered device the desired configuration of its place in the tree. */
  async sync(): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CONFIG_LOCK})`;
      await this.saveDesired(tx, await this.load(tx));
    });
  }

  private async load(db: Db): Promise<State> {
    return {
      tree: await loadTree(db),
      devices: await db.device.findMany({
        where: { enrollment: 'registered' },
        orderBy: { name: 'asc' },
      }),
    };
  }

  private async change(
    { actorId, action, targetId, previewed, revision, dryRun }: Change,
    mutate: (tx: Tx, tree: Tree) => Promise<void>,
  ): Promise<Preview> {
    let preview: Preview;
    try {
      preview = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CONFIG_LOCK})`;
        const before = await this.load(tx);
        // A preview returns the revision to save with; a save must still be at the previewed one.
        if (!dryRun && previewed && revision !== before.tree.revision) {
          throw new ConflictException(
            'La configurazione è stata modificata nel frattempo: verifica di nuovo le modifiche.',
          );
        }
        await mutate(tx, before.tree);
        const after = await this.load(tx);
        const result = {
          revision: before.tree.revision,
          devices: impact(before, after),
        };
        checkEffective(after);
        if (dryRun) throw new DryRun(result);
        await this.saveDesired(tx, after);
        await tx.settings.update({
          where: { id: 1 },
          data: { configRevision: { increment: 1 } },
        });
        await tx.auditEvent.create({ data: { actorId, action, targetId } });
        return result;
      });
    } catch (error) {
      if (error instanceof DryRun) return error.preview;
      throw error;
    }
    this.devices.events.next({ type: 'config.changed', data: {} });
    return preview;
  }

  /** A new desired revision for each device whose effective configuration is not the stored one. */
  private async saveDesired(tx: Tx, { tree, devices }: State): Promise<void> {
    for (const device of devices) {
      const resolution = resolveDevice(tree, device);
      // Without a profile the device keeps its last valid configuration (SPEC 03).
      if (!resolution) continue;
      const desired = plainValues(resolution.values);
      if (!sameValues(desired, device.desiredConfig as ConfigValues | null)) {
        await tx.device.update({
          where: { id: device.id },
          data: { desiredConfig: desired, desiredRevision: { increment: 1 } },
        });
      }
    }
  }

  /** The parent exists, is not inside the moved group, and has no other child with this name. */
  private checkPlace(
    tree: Tree,
    parentId: string,
    name: string,
    movedId?: string,
  ): void {
    if (!tree.groups.has(parentId)) {
      throw invalid({ parentId: 'Gruppo non trovato.' });
    }
    for (
      let group = tree.groups.get(parentId);
      group;
      group = group.parentId ? tree.groups.get(group.parentId) : undefined
    ) {
      if (group.id === movedId) {
        throw new ConflictException(
          'Un gruppo non può stare dentro sé stesso o un suo sottogruppo.',
        );
      }
    }
    const taken = [...tree.groups.values()].some(
      (group) =>
        group.parentId === parentId &&
        group.name === name &&
        group.id !== movedId,
    );
    if (taken) {
      throw new ConflictException(
        'In questo gruppo esiste già un sottogruppo con lo stesso nome.',
      );
    }
  }

  private checkPolicy(tree: Tree, id: string, dto: GroupPolicyDto): void {
    if (id === ROOT_GROUP_ID && dto.policyMode === 'INHERIT') {
      throw new ConflictException(
        'La radice non ha un gruppo da cui ereditare.',
      );
    }
    if (
      dto.policyMode === 'ASSIGN' &&
      !tree.profiles.has(dto.profileId ?? '')
    ) {
      throw invalid({ profileId: 'Scegli un profilo.' });
    }
  }

  private async checkProfileName(tx: Tx, name: string): Promise<void> {
    if (await tx.profile.findUnique({ where: { name } })) {
      throw invalid({ name: 'Esiste già un profilo con questo nome.' });
    }
  }
}

function configuration(
  revision: number,
  overrides: ConfigValues,
  resolution: Resolution | null,
): Configuration {
  return {
    revision,
    profile: ref(resolution?.profile),
    assignedBy: ref(resolution?.assignedBy),
    overrides,
    inherited: resolution?.values ?? null,
  };
}

function sameValues(a: ConfigValues, b: ConfigValues | null): boolean {
  const keys = Object.keys(a);
  return (
    b !== null &&
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  );
}

/** Registered devices whose effective configuration differs between the two states. */
function impact(before: State, after: State): DeviceImpact[] {
  return after.devices.flatMap((device) => {
    const old = before.devices.find((d) => d.id === device.id);
    const from = old ? resolveDevice(before.tree, old)?.values : undefined;
    const to = resolveDevice(after.tree, device)?.values;
    const changes = Object.keys(to ?? from ?? {})
      .map((key) => ({
        key,
        from: from?.[key]?.value ?? null,
        to: to?.[key]?.value ?? null,
      }))
      .filter((change) => change.from !== change.to);
    return changes.length > 0
      ? [
          {
            id: device.id,
            name: device.name,
            presence: device.presence,
            changes,
          },
        ]
      : [];
  });
}

/** No group or device may end up with an invalid combination of fields. */
function checkEffective({ tree, devices }: State): void {
  const nodes = [
    ...[...tree.groups.values()].map((group) => ({
      label: `il gruppo ${group.name}`,
      resolution: resolve(tree.groups, tree.profiles, group.id),
    })),
    ...devices.map((device) => ({
      label: `il dispositivo ${device.name}`,
      resolution: resolveDevice(tree, device),
    })),
  ];
  for (const { label, resolution } of nodes) {
    if (!resolution) continue;
    const errors = validateConfig(plainValues(resolution.values));
    if (Object.keys(errors).length > 0) {
      throw invalid(
        errors,
        `La configurazione risultante per ${label} non sarebbe valida.`,
      );
    }
  }
}
