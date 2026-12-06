import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { encrypt } from 'unixcrypt';
import { ActivitiesService } from '../activities/activities.service.js';
import type { ActivityRef } from '../activities/activities.types.js';
import { ConsoleEvents } from '../events.js';
import type {
  AdoptDeviceDto,
  ConfigureDeviceDto,
  MoveDevicesDto,
} from '../devices/devices.dto.js';
import { type Device, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma.service.js';
import { EDITABLE } from '../devices/devices.types.js';
import type { Credentials } from '../protocol.js';
import type {
  CreateGroupDto,
  CreateProfileDto,
  GroupPolicyDto,
  UpdateGroupDto,
  UpdateProfileDto,
} from './config.dto.js';
import {
  type ConfigValues,
  FIELDS,
  validateConfig,
  validateValues,
} from './config-schema.js';
import type {
  AssetRef,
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
  type Passwords,
  resolveDevice,
  ROOT_GROUP_ID,
  type Tree,
} from './tree.js';

// Arbitrary but fixed key of the PostgreSQL advisory lock that serializes changes to the tree.
const CONFIG_LOCK = 7_101_002;
// crypt(3) SHA-512, the format chpasswd -e accepts; about 0.1 s per password on the server.
const PASSWORD_HASH = '$6$rounds=50000';
/** Lifecycle states that get a desired configuration. */
const CONFIGURED: Device['enrollment'][] = [
  'registered',
  'adopting',
  'adopted',
  'failed',
];
/** The device has, or is creating, the managed accounts: their names and passwords must stay usable. */
const MANAGED: Device['enrollment'][] = ['adopting', 'adopted'];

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
  /** Runs once the new desired configurations are saved, in the same transaction. */
  afterSave?: (tx: Tx, after: State) => Promise<void>;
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

/** The passwords a device of this configuration needs: the admin's always, the user's without autologin. */
function credentials(
  passwords: Passwords | undefined,
  config: ConfigValues,
): { credentials: Credentials | null; missing: Record<string, string> } {
  const missing: Record<string, string> = {};
  if (!passwords?.admin) {
    missing.adminPassword = 'Imposta la password dell’amministratore locale.';
  }
  if (config['session.autologin'] === false && !passwords?.user) {
    missing.userPassword =
      'Senza accesso automatico serve la password dell’account operativo.';
  }
  return {
    credentials: passwords?.admin
      ? {
          adminPasswordHash: passwords.admin,
          ...(passwords.user && { userPasswordHash: passwords.user }),
        }
      : null,
    missing,
  };
}

const deviceCredentials = (tree: Tree, resolution: Resolution) =>
  credentials(
    tree.passwords.get(resolution.profile.id),
    plainValues(resolution.values),
  );

const sameCredentials = (a: Credentials | null, b: Credentials | null) =>
  a?.adminPasswordHash === b?.adminPasswordHash &&
  a?.userPasswordHash === b?.userPasswordHash;

const hash = (password?: string) =>
  password === undefined ? undefined : encrypt(password, PASSWORD_HASH);

/**
 * Groups, profiles, overrides and device placement (SPEC 03, 12.2). Every change runs alone, in one
 * transaction: it is applied, the whole tree is resolved and validated again, and each device whose
 * effective configuration changed gets a new desired revision. A preview is the same change, rolled back.
 */
@Injectable()
export class ConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: ConsoleEvents,
    private readonly activities: ActivitiesService,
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
        // Rejected, revoked and removed devices cannot move: the root keeps their history. Undone with the
        // transaction if the group cannot go.
        await tx.device.updateMany({
          where: {
            groupId: id,
            enrollment: { in: ['rejected', 'revoked', 'removed'] },
          },
          data: { groupId: ROOT_GROUP_ID },
        });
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
      adminPasswordSet: profile.adminPasswordHash !== null,
      userPasswordSet: profile.userPasswordHash !== null,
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
    const { config, adminPassword, userPassword } = dto;
    checkValues(config, true);
    let id = '';
    await this.change({ actorId, action: 'profile.create' }, async (tx) => {
      await this.checkProfileName(tx, dto.name);
      const passwords = {
        admin: hash(adminPassword),
        user: hash(userPassword),
      };
      const errors = {
        ...validateConfig(config),
        ...credentials(
          { admin: passwords.admin ?? null, user: passwords.user ?? null },
          config,
        ).missing,
      };
      if (Object.keys(errors).length > 0) throw invalid(errors);
      ({ id } = await tx.profile.create({
        data: {
          name: dto.name,
          description: dto.description,
          config,
          adminPasswordHash: passwords.admin,
          userPasswordHash: passwords.user,
        },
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
    const { config, adminPassword, userPassword, ...names } = dto;
    if (config) checkValues(config, true);
    const passwordsChange =
      adminPassword !== undefined || userPassword !== undefined;
    return this.change(
      {
        actorId,
        action: 'profile.update',
        targetId: id,
        previewed: !!config || passwordsChange,
        revision,
        dryRun,
      },
      async (tx, tree) => {
        const profile = tree.profiles.get(id);
        if (!profile) throw new NotFoundException('Profilo non trovato.');
        if (names.name !== undefined && names.name !== profile.name) {
          await this.checkProfileName(tx, names.name);
        }
        // A new password is an explicit reset: it is set again on every device of the profile.
        const passwords = {
          admin: hash(adminPassword) ?? tree.passwords.get(id)!.admin,
          user: hash(userPassword) ?? tree.passwords.get(id)!.user,
        };
        if (config || passwordsChange) {
          const errors = {
            ...validateConfig(config ?? profile.config),
            ...credentials(passwords, config ?? profile.config).missing,
          };
          if (Object.keys(errors).length > 0) throw invalid(errors);
        }
        await tx.profile.update({
          where: { id },
          data: {
            ...names,
            config,
            adminPasswordHash: passwords.admin,
            userPasswordHash: passwords.user,
          },
        });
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

  /** `groupId`: what the device would inherit there, e.g. before adopting it into that group. */
  async deviceConfiguration(
    id: string,
    groupId?: string,
  ): Promise<Configuration> {
    const tree = await loadTree(this.prisma);
    const device = await this.prisma.device.findUnique({ where: { id } });
    if (!device) throw new NotFoundException('Dispositivo non trovato.');
    if (groupId && !tree.groups.has(groupId)) {
      throw new NotFoundException('Gruppo non trovato.');
    }
    return configuration(
      tree.revision,
      device.overrides as ConfigValues,
      resolve(tree.groups, tree.profiles, groupId ?? device.groupId),
    );
  }

  /**
   * Adotta (SPEC 02): name and destination, then the one-time destructive conversion, in one change.
   * Only an online device whose agent can adopt, with a valid profile and its passwords at the destination.
   */
  async adopt(
    actorId: string,
    id: string,
    { name, groupId }: AdoptDeviceDto,
  ): Promise<ActivityRef> {
    let created: { activityId: string; targetIds: string[] } | undefined;
    await this.change(
      {
        actorId,
        action: 'device.adopt',
        targetId: id,
        afterSave: async (tx, { tree, devices }) => {
          const device = devices.find((d) => d.id === id)!;
          const resolution = resolveDevice(tree, device);
          if (!resolution) {
            throw new ConflictException(
              'Nella destinazione il dispositivo non ha un profilo: assegna un profilo al gruppo o scegli un altro gruppo.',
            );
          }
          const { missing } = deviceCredentials(tree, resolution);
          if (Object.keys(missing).length > 0) {
            throw new ConflictException(
              `Profilo ${resolution.profile.name}: ${Object.values(missing).join(' ')}`,
            );
          }
          // Conditional: a hello reporting the device adopted may have landed since the check below.
          const { count } = await tx.device.updateMany({
            where: { id, enrollment: { in: ['registered', 'failed'] } },
            data: { enrollment: 'adopting', configError: null },
          });
          if (count === 0) {
            throw new ConflictException(
              'Il dispositivo non è in attesa di adozione.',
            );
          }
          const { desiredRevision } = await tx.device.findUniqueOrThrow({
            where: { id },
          });
          created = await this.activities.create(tx, 'adopt', actorId, [
            { id, desiredRevision },
          ]);
        },
      },
      async (tx, tree) => {
        const device = await tx.device.findUnique({ where: { id } });
        if (!device) throw new NotFoundException('Dispositivo non trovato.');
        if (
          device.enrollment !== 'registered' &&
          device.enrollment !== 'failed'
        ) {
          throw new ConflictException(
            'Il dispositivo non è in attesa di adozione.',
          );
        }
        if (device.presence !== 'online') {
          throw new ConflictException(
            'Il dispositivo non è online: l’adozione parte solo con il dispositivo connesso.',
          );
        }
        if (!device.capabilities.includes('adoption')) {
          throw new ConflictException(
            'L’agent di questo dispositivo non esegue l’adozione: aggiornalo eseguendo di nuovo il comando di installazione.',
          );
        }
        if (!tree.groups.has(groupId)) {
          throw invalid({ groupId: 'Gruppo non trovato.' });
        }
        await tx.device.update({ where: { id }, data: { name, groupId } });
      },
    );
    await this.activities.dispatch(created!.targetIds);
    return { activityId: created!.activityId };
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
        const { count } = await tx.device.updateMany({
          where: { id, enrollment: { in: EDITABLE } },
          data: { groupId, overrides },
        });
        if (count === 0) {
          if (!(await tx.device.findUnique({ where: { id } }))) {
            throw new NotFoundException('Dispositivo non trovato.');
          }
          throw new ConflictException(
            'Il dispositivo non si può spostare né personalizzare nello stato attuale.',
          );
        }
      },
    );
  }

  /** Sposta (#64): the selected devices into one group, as one change with one preview. */
  moveDevices(
    actorId: string,
    groupId: string,
    { deviceIds, revision }: MoveDevicesDto,
    dryRun: boolean,
  ): Promise<Preview> {
    return this.change(
      {
        actorId,
        action: 'devices.move',
        targetId: groupId,
        previewed: true,
        revision,
        dryRun,
        // Each device's history, as a move from its row.
        afterSave: async (tx) => {
          await tx.auditEvent.createMany({
            data: deviceIds.map((targetId) => ({
              actorId,
              action: 'device.configure',
              targetId,
            })),
          });
        },
      },
      async (tx, tree) => {
        if (!tree.groups.has(groupId)) {
          throw new NotFoundException('Gruppo non trovato.');
        }
        // All or nothing: the selection confirmed in the console, checked again here.
        const { count } = await tx.device.updateMany({
          where: { id: { in: deviceIds }, enrollment: { in: EDITABLE } },
          data: { groupId },
        });
        if (count !== deviceIds.length) {
          throw new ConflictException(
            'Uno dei dispositivi selezionati non esiste più o non si può spostare nello stato attuale: aggiorna e riprova.',
          );
        }
      },
    );
  }

  /** Stores an image by its hash; the same image again is the same asset. */
  async uploadAsset(data: unknown): Promise<AssetRef> {
    const contentType = Buffer.isBuffer(data) ? imageType(data) : undefined;
    if (!Buffer.isBuffer(data) || !contentType) {
      throw new BadRequestException('Carica un’immagine PNG o JPEG.');
    }
    const sha256 = createHash('sha256').update(data).digest('hex');
    await this.prisma.asset.upsert({
      where: { sha256 },
      create: { sha256, contentType, data: new Uint8Array(data) },
      update: {},
    });
    return { sha256 };
  }

  async asset(
    sha256: string,
  ): Promise<{ data: Uint8Array; contentType: string }> {
    const asset = /^[0-9a-f]{64}$/.test(sha256)
      ? await this.prisma.asset.findUnique({ where: { sha256 } })
      : null;
    if (!asset) throw new NotFoundException('Immagine non trovata.');
    return asset;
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
        where: { enrollment: { in: CONFIGURED } },
        orderBy: { name: 'asc' },
      }),
    };
  }

  private async change(
    {
      actorId,
      action,
      targetId,
      previewed,
      revision,
      dryRun,
      afterSave,
    }: Change,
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
        checkAccountNames(before, after);
        await checkImages(tx, after);
        if (dryRun) throw new DryRun(result);
        await this.saveDesired(tx, after);
        await afterSave?.(tx, after);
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
    this.events.next({ type: 'config.changed', data: {} });
    await this.activities.realign(actorId);
    return preview;
  }

  /** A new desired revision for each device whose effective configuration or passwords changed. */
  private async saveDesired(tx: Tx, { tree, devices }: State): Promise<void> {
    for (const device of devices) {
      const resolution = resolveDevice(tree, device);
      // Without a profile the device keeps its last valid configuration (SPEC 03).
      if (!resolution) continue;
      const desired = plainValues(resolution.values);
      const { credentials } = deviceCredentials(tree, resolution);
      if (
        !sameValues(desired, device.desiredConfig as ConfigValues | null) ||
        !sameCredentials(
          credentials,
          device.desiredCredentials as Credentials | null,
        )
      ) {
        await tx.device.update({
          where: { id: device.id },
          data: {
            desiredConfig: desired,
            desiredCredentials: credentials ?? Prisma.DbNull,
            desiredRevision: { increment: 1 },
          },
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

/** Devices whose effective configuration or passwords differ between the two states. */
function impact(before: State, after: State): DeviceImpact[] {
  return after.devices.flatMap((device) => {
    const old = before.devices.find((d) => d.id === device.id);
    const from = old ? resolveDevice(before.tree, old) : null;
    const to = resolveDevice(after.tree, device);
    const changes = Object.keys(to?.values ?? from?.values ?? {})
      .map((key) => ({
        key,
        from: from?.values[key]?.value ?? null,
        to: to?.values[key]?.value ?? null,
      }))
      .filter((change) => change.from !== change.to);
    // Without a profile the device keeps its passwords too.
    const passwords =
      !!from &&
      !!to &&
      !sameCredentials(
        deviceCredentials(before.tree, from).credentials,
        deviceCredentials(after.tree, to).credentials,
      );
    return changes.length > 0 || passwords
      ? [
          {
            id: device.id,
            name: device.name,
            presence: device.presence,
            changes,
            passwords,
          },
        ]
      : [];
  });
}

/** Adopted devices keep the account names they were adopted with: renaming accounts is not supported. */
function checkAccountNames(before: State, after: State): void {
  for (const device of after.devices) {
    const old = before.devices.find((d) => d.id === device.id);
    if (!old || !MANAGED.includes(old.enrollment)) continue;
    const from = resolveDevice(before.tree, old)?.values;
    const to = resolveDevice(after.tree, device)?.values;
    for (const key of ['session.userName', 'session.adminName']) {
      if (from && to && from[key]!.value !== to[key]!.value) {
        throw invalid(
          {
            [key]: `${device.name} è già adottato con l’account ${String(from[key]!.value)}: il nome non cambia sui dispositivi adottati.`,
          },
          `La modifica rinominerebbe un account locale di ${device.name}, già adottato.`,
        );
      }
    }
  }
}

/** By its magic bytes, not by the type the client declares. */
function imageType(data: Buffer): string | undefined {
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return 'image/png';
  }
  if (data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) {
    return 'image/jpeg';
  }
  return undefined;
}

/** Every image a profile or override names must have been uploaded: a device could not download it. */
async function checkImages(db: Db, { tree, devices }: State): Promise<void> {
  const keys = FIELDS.filter((field) => field.image).map((field) => field.key);
  const named = [
    ...[...tree.profiles.values()].map((profile) => profile.config),
    ...[...tree.groups.values()].map((group) => group.overrides),
    ...devices.map((device) => device.overrides as ConfigValues),
  ].flatMap((values) =>
    keys.flatMap((key) => (values[key] ? [[key, values[key]] as const] : [])),
  );
  const found = await db.asset.findMany({
    where: { sha256: { in: named.map(([, sha]) => String(sha)) } },
    select: { sha256: true },
  });
  const missing = named.find(
    ([, sha]) => !found.some((asset) => asset.sha256 === sha),
  );
  if (missing) {
    throw invalid({ [missing[0]]: 'Immagine non trovata: caricala di nuovo.' });
  }
}

/**
 * No group or device may end up with an invalid combination of fields, and an adopted device keeps the
 * passwords its accounts need.
 */
function checkEffective({ tree, devices }: State): void {
  const nodes = [
    ...[...tree.groups.values()].map((group) => ({
      label: `il gruppo ${group.name}`,
      resolution: resolve(tree.groups, tree.profiles, group.id),
      managed: false,
    })),
    ...devices.map((device) => ({
      label: `il dispositivo ${device.name}`,
      resolution: resolveDevice(tree, device),
      managed: MANAGED.includes(device.enrollment),
    })),
  ];
  for (const { label, resolution, managed } of nodes) {
    if (!resolution) continue;
    const errors = {
      ...validateConfig(plainValues(resolution.values)),
      ...(managed && deviceCredentials(tree, resolution).missing),
    };
    if (Object.keys(errors).length > 0) {
      throw invalid(
        errors,
        `La configurazione risultante per ${label} non sarebbe valida.`,
      );
    }
  }
}
