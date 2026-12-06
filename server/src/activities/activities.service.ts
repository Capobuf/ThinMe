import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { ConfigValues } from '../config/config-schema.js';
import { compareVersions } from '../devices/devices.types.js';
import { requiredEnv } from '../env.js';
import { ConsoleEvents } from '../events.js';
import type {
  Activity,
  ActivityTarget,
  AssistEnd,
  Prisma,
} from '../generated/prisma/client.js';
import { page } from '../list-query.js';
import { MqttService } from '../mqtt.service.js';
import { PrismaService } from '../prisma.service.js';
import {
  type CommandMessage,
  type Credentials,
  type ResultPayload,
  LANES,
  type ResultState,
  validateResultMessage,
} from '../protocol.js';
import type {
  CreateActivityDto,
  ListActivitiesQuery,
} from './activities.dto.js';
import type {
  ActivityRef,
  ActivitySummary,
  AgentPackage,
  ActivityType,
  BulkActivityRef,
  TargetState,
} from './activities.types.js';

/** How long a command may wait for its device: MQTT message expiry and the agent's own deadline. */
const COMMAND_TTL_S = 60;
// Past the deadline the agent's acceptance may still be on its way.
const ANSWER_GRACE_MS = 30_000;
const MAX_RESULT_BYTES = 16 * 1024;
const OPEN: TargetState[] = ['queued', 'dispatched', 'accepted', 'running'];
const FINAL: string[] = ['succeeded', 'failed', 'expired'];
/**
 * States only move forward, so duplicate and late answers change nothing. The server's own conclusions (expired,
 * unconfirmed) are guesses: an answer from the agent proving more wins over them.
 */
const RANK: Record<TargetState, number> = {
  queued: 0,
  dispatched: 1,
  expired: 2,
  accepted: 3,
  running: 4,
  unconfirmed: 5,
  succeeded: 6,
  failed: 6,
};
/** Agents that keep their final results until result.ack and answer command.query (SPEC 12.6). */
const QUERY = 'command_query';
/** Control messages (result.ack, command.query) are useful only now: the broker drops them after this. */
const CONTROL_TTL_S = 60;
/** A command accepted and not finished is checked with a query after this, then after twice as long, up to the cap. */
const PROGRESS_CHECK_MS = 2 * 60_000;
const PROGRESS_CHECK_MAX_MS = 30 * 60_000;
/** One query per device in this interval: reconnects, hellos and timers do not add up to a burst. */
const QUERY_GAP_MS = 10_000;
const UNCONFIRMED =
  'L’agent non ha traccia di questo comando (stato locale perso): esito non confermabile. Verifica il dispositivo prima di ripetere l’operazione.';
const MESSAGE_TYPE = {
  adopt: 'device.adopt',
  config_apply: 'config.apply',
} as const;
/**
 * Commands without configuration (SPEC 12.6), each with its message type and its name in the console's errors.
 * The agent announces each one as a capability with the activity type's name.
 */
const POWER = {
  reboot: { message: 'device.reboot', name: 'il riavvio' },
  shutdown: { message: 'device.shutdown', name: 'lo spegnimento' },
  agent_restart: { message: 'agent.restart', name: 'il riavvio dell’agent' },
  inventory_refresh: {
    message: 'inventory.refresh',
    name: 'l’aggiornamento dell’inventario',
  },
  logs_read: { message: 'logs.read', name: 'la lettura dei log' },
  logs_follow: {
    message: 'logs.follow',
    name: 'la lettura dei log in tempo reale',
  },
} as const;
type PowerType = keyof typeof POWER;
const isPower = (type: ActivityType): type is PowerType => type in POWER;
const COMMANDS: Record<
  ActivityType,
  { message: CommandMessage['type']; name: string }
> = {
  ...POWER,
  adopt: {
    message: 'device.adopt',
    name: 'la configurazione della postazione',
  },
  config_apply: {
    message: 'config.apply',
    name: 'l’applicazione della configurazione',
  },
  assist_open: { message: 'assist.open', name: 'l’apertura dell’assistenza' },
  assist_close: {
    message: 'assist.close',
    name: 'la chiusura dell’assistenza',
  },
  agent_update: {
    message: 'agent.update',
    name: 'l’aggiornamento dell’agent',
  },
};
/** Devices one Aggiorna agent sends to at once: each downloads the package from the manager. */
const AGENT_UPDATE_BATCH = 50;
/** Debian version the agent accepts (protocol/v1/command.schema.json). */
const PACKAGE_VERSION = /^[0-9][A-Za-z0-9.+~]{0,63}$/;
/**
 * The open commands a new one of `type` must wait for on its device (protocol/v1/lanes.json): same lane, or either
 * exclusive. The others run together, e.g. log reading during a configuration or an assistance.
 */
const conflicting = (type: ActivityType): Prisma.ActivityTargetWhereInput => {
  const lane = LANES[COMMANDS[type].message];
  return {
    state: { in: OPEN },
    activity: {
      type: {
        in: (Object.keys(COMMANDS) as ActivityType[]).filter((other) => {
          const theirs = LANES[COMMANDS[other].message];
          return (
            lane === 'exclusive' || theirs === 'exclusive' || theirs === lane
          );
        }),
      },
    },
  };
};
const carriesConfig = (type: ActivityType) =>
  type === 'adopt' || type === 'config_apply';
/** User name of the GNOME Remote Desktop credential; the password is generated for each session. */
const ASSIST_USER = 'thinme';
const assistMode = (config: Prisma.JsonValue | null) =>
  (config as ConfigValues | null)?.['assist.mode'] ?? 'disabled';
/** Failure codes of an assist.open the agent refused before changing anything on the device. */
const UNTOUCHED = ['preflight', 'not_adopted', 'invalid', 'busy'];
/** Nobody uses a sharing without its viewer: one that does not connect in time ends it. */
const VIEWER_CONNECT_MS = 60_000;
/** Simple timeout of a remote assistance, from its opening. */
const ASSIST_MAX_MS = 60 * 60_000;
/** What the viewer shows when the server ends its assistance. */
const ENDED: Record<AssistEnd, string> = {
  closed: 'La sessione di assistenza è stata terminata.',
  disconnected: 'Il viewer si è scollegato: sessione di assistenza chiusa.',
  remote_closed: 'Il dispositivo ha chiuso la connessione di assistenza.',
  signed_out:
    'La tua sessione della console è terminata o il tuo ruolo è cambiato: assistenza chiusa.',
  policy:
    'La configurazione del dispositivo non consente più questa assistenza: sessione chiusa.',
  timeout: 'Tempo massimo della sessione di assistenza raggiunto.',
  offline: 'Il dispositivo si è scollegato: sessione di assistenza chiusa.',
  rebooted: 'Il dispositivo si è riavviato: sessione di assistenza chiusa.',
  failed: 'L’apertura della sessione di assistenza non è riuscita.',
  server_restart:
    'Il server ThinMe si è riavviato: sessione di assistenza chiusa.',
};

type Target = ActivityTarget & { activity: Activity };

/**
 * Commands to devices (SPEC 12.6): each target is saved before it is published, published once with
 * QoS 1 and an expiry, never retained and never re-sent; the agent's answers move it forward.
 * Only `succeeded` means the agent verified the result.
 */
@Injectable()
export class ActivitiesService
  implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(ActivitiesService.name);
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  /** The progress check of each command accepted and not finished, by target id. */
  private readonly checks = new Map<string, ReturnType<typeof setTimeout>>();
  /** When each device was last queried. */
  private readonly queried = new Map<string, number>();
  /** Commands past their deadline whose agent was asked before expiring them. */
  private readonly asked = new Set<string>();
  /** The open viewer tunnel of each remote session (AssistTunnel): called with a message, it closes. */
  readonly viewers = new Map<string, (message: string) => void>();
  // Pushes and syncs run one at a time: a device never gets two commands at once.
  private serial: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mqtt: MqttService,
    private readonly events: ConsoleEvents,
  ) {}

  /** Expiry timers do not survive a restart: commands still waiting get theirs again. */
  async onModuleInit(): Promise<void> {
    const waiting = await this.prisma.activityTarget.findMany({
      where: { state: { in: ['queued', 'dispatched'] } },
      select: { id: true, expiresAt: true },
    });
    for (const target of waiting) this.watch(target);
  }

  /** Viewer tunnels do not survive a restart: their sessions end, and realign() closes the sharing. */
  async onApplicationBootstrap(): Promise<void> {
    await this.prisma.remoteSession.updateMany({
      where: { endedAt: null, endReason: null },
      data: { endReason: 'server_restart', password: null },
    });
  }

  onModuleDestroy(): void {
    for (const timer of [...this.timers, ...this.checks.values()]) {
      clearTimeout(timer);
    }
  }

  /** Saves one target per device in the caller's transaction; dispatch() them after it commits. */
  async create(
    tx: Prisma.TransactionClient,
    type: ActivityType,
    actorId: string | null,
    devices: {
      id: string;
      desiredRevision: number;
      bootId?: string | null;
      sessionId?: string | null;
    }[],
    pkg?: AgentPackage,
  ): Promise<{ activityId: string; targetIds: string[] }> {
    const expiresAt = new Date(Date.now() + COMMAND_TTL_S * 1000);
    const power = isPower(type);
    // An agent update succeeds, like a restart, only from another agent process.
    const restarts = power || type === 'agent_update';
    const activity = await tx.activity.create({
      data: {
        type,
        actorId,
        packageVersion: pkg?.version,
        packageSha256: pkg?.sha256,
        targets: {
          create: devices.map((device) => ({
            deviceId: device.id,
            revision: carriesConfig(type) ? device.desiredRevision : null,
            // What the device runs now: a reboot or agent restart succeeds only from another one.
            bootId: power ? device.bootId : null,
            sessionId: restarts ? device.sessionId : null,
            expiresAt,
          })),
        },
      },
      include: { targets: { select: { id: true } } },
    });
    return {
      activityId: activity.id,
      targetIds: activity.targets.map((target) => target.id),
    };
  }

  async dispatch(targetIds: string[]): Promise<void> {
    for (const id of targetIds) {
      await this.send(id).catch((error: unknown) =>
        this.logger.error(`Command ${id} not sent: ${String(error)}`),
      );
    }
    this.events.next({ type: 'activity.changed', data: {} });
  }

  /**
   * Sends the desired configuration to adopted, online devices that report another revision and have no
   * command in progress (SPEC 12.6): after a change, a reconnect or the end of the previous command.
   * A revision that failed on a device is not sent again by itself: Sincronizza does it.
   */
  realign(actorId: string | null, deviceIds?: string[]): Promise<void> {
    return this.inSerial(async () => {
      await this.revokeDisallowed(deviceIds);
      await this.sendCloses(deviceIds);
      const devices = await this.prisma.device.findMany({
        where: {
          id: deviceIds && { in: deviceIds },
          enrollment: 'adopted',
          presence: 'online',
          targets: { none: conflicting('config_apply') },
        },
        select: {
          id: true,
          desiredRevision: true,
          appliedRevision: true,
          targets: {
            where: { activity: { type: 'config_apply' } },
            orderBy: { updatedAt: 'desc' },
            take: 1,
            select: { revision: true, state: true },
          },
        },
      });
      const behind = devices.filter(
        ({ desiredRevision, appliedRevision, targets: [last] }) =>
          appliedRevision !== desiredRevision &&
          !(last?.revision === desiredRevision && last.state === 'failed'),
      );
      if (behind.length === 0) return;
      const { targetIds } = await this.prisma.$transaction((tx) =>
        this.create(tx, 'config_apply', actorId, behind),
      );
      await this.dispatch(targetIds);
    }).catch((error: unknown) =>
      this.logger.error(`Configuration push failed: ${String(error)}`),
    );
  }

  /** Sincronizza: applies the desired configuration again, also when the device reports it applied. */
  sync(actorId: string, deviceId: string): Promise<ActivityRef> {
    return this.inSerial(async () => {
      const { activityId, targetIds } = await this.prisma.$transaction(
        async (tx) => {
          const device = await this.syncable(tx, deviceId);
          await tx.auditEvent.create({
            data: { actorId, action: 'device.sync', targetId: deviceId },
          });
          return this.create(tx, 'config_apply', actorId, [device]);
        },
      );
      await this.dispatch(targetIds);
      return { activityId };
    });
  }

  /**
   * Azioni massive (#64): one activity for the selected devices that can run the command now, with the checks of a
   * single device; the others are left out with the reason. The list is the one the console confirmed. Aggiorna
   * agent (#50, also for one device) sends every device the package served now, fixed in the activity.
   */
  bulk(
    actorId: string,
    { type, deviceIds }: CreateActivityDto,
  ): Promise<BulkActivityRef> {
    return this.inSerial(async () => {
      let pkg: AgentPackage | undefined;
      if (type === 'agent_update') {
        pkg = (await this.agentPackage()) ?? undefined;
        if (!pkg) {
          throw new ConflictException(
            'Il pacchetto dell’agent non è disponibile sul server o non corrisponde ai suoi metadati: ricostruiscilo con agent/package.sh.',
          );
        }
      }
      const { activityId, targetIds, skipped } = await this.prisma.$transaction(
        async (tx) => {
          const ready = [];
          const skipped: BulkActivityRef['skipped'] = [];
          for (const deviceId of deviceIds) {
            try {
              if (pkg && ready.length === AGENT_UPDATE_BATCH) {
                throw new ConflictException(
                  `Al massimo ${AGENT_UPDATE_BATCH} aggiornamenti per richiesta: ripeti per i restanti.`,
                );
              }
              ready.push(
                type === 'config_apply'
                  ? await this.syncable(tx, deviceId)
                  : pkg
                    ? await this.updatable(tx, deviceId, pkg)
                    : await this.ready(tx, deviceId, type),
              );
            } catch (error) {
              if (!(error instanceof HttpException)) throw error;
              skipped.push({ deviceId, reason: error.message });
            }
          }
          if (ready.length === 0) {
            throw new ConflictException(
              skipped.length === 1
                ? skipped[0]!.reason
                : 'Nessuno dei dispositivi selezionati può riceverlo ora: offline, non adottati, con un comando incompatibile in corso o con l’agent da aggiornare.',
            );
          }
          await tx.auditEvent.createMany({
            data: ready.map((device) => ({
              actorId,
              action:
                type === 'config_apply'
                  ? 'device.sync'
                  : COMMANDS[type].message,
              targetId: device.id,
            })),
          });
          return {
            ...(await this.create(tx, type, actorId, ready, pkg)),
            skipped,
          };
        },
      );
      await this.dispatch(targetIds);
      return { activityId, skipped };
    });
  }

  /**
   * Riavvia, Spegni, Riavvia agent, Aggiorna inventario, Aggiorna log (SPEC 12.6): only an adopted, online device whose agent
   * can do it, with no command in progress. The configuration revisions and the lifecycle stay as they are.
   */
  power(
    actorId: string,
    deviceId: string,
    type: PowerType,
  ): Promise<ActivityRef> {
    const { message } = POWER[type];
    return this.inSerial(async () => {
      const { activityId, targetIds } = await this.prisma.$transaction(
        async (tx) => {
          const device = await this.ready(tx, deviceId, type);
          await tx.auditEvent.create({
            data: { actorId, action: message, targetId: deviceId },
          });
          return this.create(tx, type, actorId, [device]);
        },
      );
      await this.dispatch(targetIds);
      return { activityId };
    });
  }

  /**
   * Assistenza (SPEC 07.5): the device's effective policy must allow it, and a device has one session at a time.
   * The server generates the session's GNOME Remote Desktop password: it goes to the agent once, with the
   * command, and stays in the database for the viewer until the session ends.
   */
  openAssist(actorId: string, deviceId: string): Promise<ActivityRef> {
    return this.inSerial(async () => {
      const { activityId, targetIds } = await this.prisma.$transaction(
        async (tx) => {
          const device = await this.ready(
            tx,
            deviceId,
            'assist_open',
            'assist',
          );
          const mode = assistMode(device.desiredConfig);
          if (mode === 'disabled') {
            throw new ForbiddenException(
              'La configurazione del dispositivo non consente l’assistenza remota.',
            );
          }
          const open = await tx.remoteSession.findFirst({
            where: { deviceId, endedAt: null },
          });
          if (open) {
            throw new ConflictException(
              open.endReason
                ? 'La sessione di assistenza precedente è ancora in chiusura sul dispositivo.'
                : 'Una sessione di assistenza è già aperta su questo dispositivo.',
            );
          }
          await tx.auditEvent.create({
            data: { actorId, action: 'assist.open', targetId: deviceId },
          });
          const created = await this.create(tx, 'assist_open', actorId, [
            device,
          ]);
          await tx.remoteSession.create({
            data: {
              deviceId,
              operatorId: actorId,
              viewOnly: mode === 'view',
              bootId: device.bootId,
              targetId: created.targetIds[0]!,
              password: randomBytes(24).toString('base64url'),
            },
          });
          return created;
        },
      );
      await this.dispatch(targetIds);
      return { activityId };
    });
  }

  /**
   * Termina: the session's access ends at once, and the device closes the sharing now or as soon as it can take
   * the command (realign). Without a session to end the close is sent now: the agent's close is idempotent and
   * also stops a sharing the server no longer knows about.
   */
  async closeAssist(actorId: string, deviceId: string): Promise<void> {
    const open = await this.prisma.remoteSession.findFirst({
      where: { deviceId, endedAt: null, endReason: null },
    });
    if (open && (await this.endAssist(open.id, 'closed'))) {
      await this.prisma.auditEvent.create({
        data: { actorId, action: 'assist.close', targetId: deviceId },
      });
      return;
    }
    await this.inSerial(async () => {
      const { targetIds } = await this.prisma.$transaction(async (tx) => {
        const device = await this.ready(tx, deviceId, 'assist_close', 'assist');
        await tx.auditEvent.create({
          data: { actorId, action: 'assist.close', targetId: deviceId },
        });
        return this.create(tx, 'assist_close', actorId, [device]);
      });
      await this.dispatch(targetIds);
    });
  }

  /**
   * Ends the access of a remote assistance at once: credential forgotten, viewer closed. realign() then closes
   * the sharing on the device. False if it had already ended.
   */
  async endAssist(id: string, reason: AssistEnd): Promise<boolean> {
    const [session] = await this.revoke({ id }, reason);
    if (!session) return false;
    await this.realign(null, [session.deviceId]);
    return true;
  }

  /** Ends the assistance if its session has no viewer `ms` from now. */
  expectViewer(id: string, ms: number, reason: AssistEnd): void {
    this.later(ms, async () => {
      if (!this.viewers.has(id)) await this.endAssist(id, reason);
    });
  }

  /** GNOME Remote Desktop does not survive a reboot: a hello from another boot ends the device's session. */
  async booted(deviceId: string, bootId: string): Promise<void> {
    await this.finishSessions(
      { deviceId, bootId: { not: bootId } },
      'rebooted',
    );
  }

  private async revoke(
    where: Prisma.RemoteSessionWhereInput,
    reason: AssistEnd,
  ): Promise<{ id: string; deviceId: string }[]> {
    const sessions = await this.prisma.remoteSession.findMany({
      where: { ...where, endedAt: null, endReason: null },
      select: { id: true, deviceId: true },
    });
    if (sessions.length === 0) return [];
    await this.prisma.remoteSession.updateMany({
      where: { id: { in: sessions.map((s) => s.id) }, endReason: null },
      data: { endReason: reason, password: null },
    });
    for (const { id, deviceId } of sessions) {
      this.viewers.get(id)?.(ENDED[reason]);
      this.changed(deviceId);
    }
    return sessions;
  }

  /** The sharing is over on the device: its sessions end, with `reason` if nothing ended their access before. */
  private async finishSessions(
    where: Prisma.RemoteSessionWhereInput,
    reason: AssistEnd,
  ): Promise<void> {
    await this.revoke(where, reason);
    await this.prisma.remoteSession.updateMany({
      where: { ...where, endedAt: null },
      data: { endedAt: new Date(), password: null },
    });
  }

  /** A session opened in a mode the device's policy no longer allows ends (SPEC 07.5). */
  private async revokeDisallowed(deviceIds?: string[]): Promise<void> {
    const open = await this.prisma.remoteSession.findMany({
      where: {
        deviceId: deviceIds && { in: deviceIds },
        endedAt: null,
        endReason: null,
      },
      select: { id: true, viewOnly: true, device: true },
    });
    const disallowed = open.filter(
      (session) =>
        assistMode(session.device.desiredConfig) !==
        (session.viewOnly ? 'view' : 'control'),
    );
    if (disallowed.length > 0) {
      await this.revoke({ id: { in: disallowed.map((s) => s.id) } }, 'policy');
    }
  }

  /**
   * Closes the sharing of ended sessions on devices that can take the command now. A close that failed is not
   * sent again by itself: Termina sends it, a new boot ends the session.
   */
  private async sendCloses(deviceIds?: string[]): Promise<void> {
    const closing = await this.prisma.remoteSession.findMany({
      where: {
        deviceId: deviceIds && { in: deviceIds },
        endedAt: null,
        endReason: { not: null },
        device: {
          enrollment: 'adopted',
          presence: 'online',
          capabilities: { has: 'assist' },
          targets: { none: conflicting('assist_close') },
        },
      },
      select: {
        createdAt: true,
        device: {
          select: {
            id: true,
            desiredRevision: true,
            targets: {
              where: { activity: { type: 'assist_close' } },
              orderBy: { activity: { createdAt: 'desc' } },
              take: 1,
              select: {
                state: true,
                activity: { select: { createdAt: true } },
              },
            },
          },
        },
      },
    });
    const devices = new Map(
      closing
        .filter(
          ({
            createdAt,
            device: {
              targets: [last],
            },
          }) =>
            !(last?.state === 'failed' && last.activity.createdAt > createdAt),
        )
        .map(({ device }) => [device.id, device]),
    );
    if (devices.size === 0) return;
    const { targetIds } = await this.prisma.$transaction((tx) =>
      this.create(tx, 'assist_close', null, [...devices.values()]),
    );
    await this.dispatch(targetIds);
  }

  /** An adopted, online device with no conflicting command in progress: Sincronizza. */
  private async syncable(tx: Prisma.TransactionClient, deviceId: string) {
    const device = await tx.device.findUnique({
      where: { id: deviceId },
      include: this.blocking('config_apply'),
    });
    if (!device) throw new NotFoundException('Dispositivo non trovato.');
    if (device.enrollment !== 'adopted') {
      throw new ConflictException(
        'Solo un dispositivo adottato riceve la configurazione.',
      );
    }
    if (device.presence !== 'online') {
      throw new ConflictException(
        'Il dispositivo non è online: riceverà la configurazione quando si ricollega.',
      );
    }
    this.assertFree(device.targets);
    return device;
  }

  /**
   * An adopted, online device whose agent announces the capability (by default the activity type), with no
   * conflicting command in progress.
   */
  private async ready(
    tx: Prisma.TransactionClient,
    deviceId: string,
    type: Exclude<ActivityType, 'adopt' | 'config_apply'>,
    capability: string = type,
  ) {
    const { name } = COMMANDS[type];
    const device = await tx.device.findUnique({
      where: { id: deviceId },
      include: this.blocking(type),
    });
    if (!device) throw new NotFoundException('Dispositivo non trovato.');
    if (device.enrollment !== 'adopted') {
      throw new ConflictException(
        `Solo un dispositivo adottato riceve ${name} dalla console.`,
      );
    }
    if (device.presence !== 'online') {
      throw new ConflictException(
        `Il dispositivo non è online: ${name} non viene accodato.`,
      );
    }
    if (!device.capabilities.includes(capability)) {
      throw new ConflictException(
        type === 'agent_update'
          ? 'Questo agent non si aggiorna da remoto: aggiornalo una volta con il comando di installazione di Aggiungi dispositivo, che conserva identità e configurazione.'
          : `L’agent di questo dispositivo non supporta ${name}: va aggiornato.`,
      );
    }
    this.assertFree(device.targets);
    return device;
  }

  /** Aggiorna agent (#50): a device ready for the command, older than the package, with no assistance open. */
  private async updatable(
    tx: Prisma.TransactionClient,
    deviceId: string,
    pkg: AgentPackage,
  ) {
    const device = await this.ready(tx, deviceId, 'agent_update');
    const order = compareVersions(device.agentVersion, pkg.version);
    if (order === 0) {
      throw new ConflictException(
        `L’agent è già alla versione ${pkg.version}.`,
      );
    }
    if (order === null || order > 0) {
      throw new ConflictException(
        `L’agent ${device.agentVersion ?? 'senza versione'} non è più vecchio del pacchetto ${pkg.version}: nessun aggiornamento (un downgrade si fa solo con l’installer).`,
      );
    }
    if (await tx.remoteSession.count({ where: { deviceId, endedAt: null } })) {
      throw new ConflictException(
        'Assistenza remota in corso: aggiorna l’agent al suo termine.',
      );
    }
    return device;
  }

  /** Last package read, by file state: hashing it again only when it changed. */
  private offered?: { key: string; pkg: AgentPackage | null };

  /**
   * The agent package the manager serves now (agent/package.sh): its version from thinme-agent.json, offered only
   * while the .deb really has the SHA-256 written there. null when missing or inconsistent.
   */
  async agentPackage(): Promise<AgentPackage | null> {
    const dir = requiredEnv('AGENT_DIST_DIR');
    const deb = join(dir, 'thinme-agent.deb');
    let key: string;
    try {
      const [file, meta] = await Promise.all([
        stat(deb),
        readFile(join(dir, 'thinme-agent.json'), 'utf8'),
      ]);
      key = `${file.mtimeMs}:${file.size}:${meta}`;
      if (this.offered?.key === key) return this.offered.pkg;
      const { version, sha256 } = JSON.parse(meta) as Partial<AgentPackage>;
      const actual = createHash('sha256')
        .update(await readFile(deb))
        .digest('hex');
      const pkg =
        typeof version === 'string' &&
        PACKAGE_VERSION.test(version) &&
        sha256 === actual
          ? { version, sha256 }
          : null;
      if (!pkg) {
        this.logger.warn(
          'Agent package not offered: thinme-agent.json does not match thinme-agent.deb',
        );
      }
      this.offered = { key, pkg };
      return pkg;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn(`Agent package not offered: ${String(error)}`);
      }
      return null;
    }
  }

  /** The device's oldest open command that conflicts with one of `type`. */
  private blocking(type: ActivityType) {
    return {
      targets: {
        where: conflicting(type),
        orderBy: { activity: { createdAt: 'asc' } },
        take: 1,
        include: { activity: true },
      },
    } satisfies Prisma.DeviceInclude;
  }

  /** 409 naming the command in the way, with its activity for the console. */
  private assertFree(targets: Target[]): void {
    const [target] = targets;
    if (!target) return;
    const { name } = COMMANDS[target.activity.type];
    throw new ConflictException({
      message: `${name[0]!.toUpperCase()}${name.slice(1)} è già in corso su questo dispositivo: attendi il suo esito.`,
      activityId: target.activityId,
    });
  }

  /**
   * A device that goes offline proves no shutdown (SPEC 12.6): one the agent did not confirm stays open and says
   * that its outcome cannot be confirmed until the agent reports it.
   */
  async disconnected(deviceId: string): Promise<void> {
    await this.revoke({ deviceId }, 'offline');
    const { count } = await this.prisma.activityTarget.updateMany({
      where: {
        deviceId,
        state: { in: ['accepted', 'running'] },
        activity: { type: 'shutdown' },
      },
      data: {
        error:
          'Il dispositivo si è scollegato senza confermare lo spegnimento: esito non confermabile.',
      },
    });
    if (count > 0) this.changed(deviceId);
  }

  /**
   * An answer on a device's own result topic: `deviceId` comes from the topic, never from the payload. Resolves once
   * the answer and its effects are saved (DevicesService sends the PUBACK then); what follows (result.ack, pushes)
   * is not awaited, since it publishes.
   */
  async applyResult(deviceId: string, payload: Buffer): Promise<void> {
    let message: unknown;
    try {
      if (payload.length > MAX_RESULT_BYTES) throw new Error('too large');
      message = JSON.parse(payload.toString('utf8'));
    } catch (error) {
      this.logger.warn(`Rejected result from ${deviceId}: ${String(error)}`);
      return;
    }
    if (!validateResultMessage(message)) {
      this.logger.warn(
        `Rejected result from ${deviceId}: ${JSON.stringify(validateResultMessage.errors)}`,
      );
      return;
    }
    if (message.type === 'command.result') {
      await this.settle(deviceId, message.commandId, message.payload);
      return;
    }
    for (const known of message.payload.commands) {
      const { commandId, state, ...rest } = known;
      if (state === 'unknown') {
        await this.unknown(deviceId, commandId);
      } else if (FINAL.includes(state)) {
        await this.settle(deviceId, commandId, {
          ...rest,
          state,
        } as ResultPayload);
      }
      // queued, accepted, running: still in progress on the device; its progress check asks again later.
      else this.checkLater(commandId, PROGRESS_CHECK_MS);
    }
  }

  /** One state of a command reported by its agent: a final one is acknowledged once saved (result.ack). */
  private async settle(
    deviceId: string,
    commandId: string,
    reported: ResultPayload,
  ): Promise<void> {
    let result = reported;
    const target = await this.prisma.activityTarget.findFirst({
      where: { id: commandId, deviceId },
      include: {
        activity: true,
        device: {
          select: { bootId: true, sessionId: true, agentVersion: true },
        },
      },
    });
    const final = FINAL.includes(result.state);
    if (!target) {
      this.logger.warn(
        `Result for unknown command ${commandId} of ${deviceId}`,
      );
      // Only for a device of this server: another server on the same broker must not acknowledge its results.
      if (
        final &&
        (await this.prisma.device.count({ where: { id: deviceId } }))
      ) {
        this.ack(deviceId, commandId);
      }
      return;
    }
    // The agent reports a reboot from the next boot and an agent restart or update from the new process, after the
    // hello of that connection (same queue).
    const { type, packageVersion } = target.activity;
    const unverified =
      result.state !== 'succeeded'
        ? null
        : type === 'reboot' &&
            (!target.device.bootId || target.device.bootId === target.bootId)
          ? 'Il dispositivo non ha annunciato un nuovo avvio.'
          : (type === 'agent_restart' || type === 'agent_update') &&
              (!target.device.sessionId ||
                target.device.sessionId === target.sessionId)
            ? 'L’agent non si è ricollegato con una nuova sessione.'
            : type === 'agent_update' &&
                target.device.agentVersion !== packageVersion
              ? `L’agent ricollegato dichiara la versione ${target.device.agentVersion ?? '—'}, non ${packageVersion}.`
              : null;
    if (unverified) {
      result = {
        state: 'failed',
        phase: 'verify',
        error: { code: 'verify', message: unverified },
      };
    }
    const { state } = result;
    if (
      RANK[state] < RANK[target.state] ||
      (RANK[state] === RANK[target.state] && state !== 'running')
    ) {
      this.logger.log(
        `Ignored ${state} of command ${commandId}: already ${target.state}`,
      );
      if (final) this.ack(deviceId, commandId);
      return;
    }
    const now = new Date();
    const { count } = await this.prisma.activityTarget.updateMany({
      // Only from the state read above: expire() and the progress checks run outside the result queue.
      where: { id: commandId, state: target.state },
      data: {
        state,
        phase: result.phase ?? target.phase,
        error: result.error?.message ?? null,
        acceptedAt: target.acceptedAt ?? (state === 'expired' ? null : now),
        finishedAt: final ? now : null,
      },
    });
    if (count === 0) {
      await this.settle(deviceId, commandId, reported);
      return;
    }
    await this.updateDevice(target, state, result);
    await this.endSession(target, result);
    this.changed(deviceId);
    if (!final) {
      this.checkLater(commandId, PROGRESS_CHECK_MS);
      return;
    }
    this.ack(deviceId, commandId);
    this.stopCheck(commandId);
    // Not after the agent's own `expired` (e.g. its clock is ahead): the same push would expire again at once.
    if (state !== 'expired') void this.realign(null, [deviceId]);
  }

  /**
   * The agent has no record of a command: never proof that it did not run. One accepted is closed as unconfirmed,
   * since the agent records a command before accepting it, so its records are lost; one not started after its
   * deadline will never start (the agent checks it), so it expired. Anything else waits.
   */
  private async unknown(deviceId: string, commandId: string): Promise<void> {
    const target = await this.prisma.activityTarget.findFirst({
      where: { id: commandId, deviceId },
      include: { activity: true },
    });
    if (!target) return;
    if (target.state === 'queued' || target.state === 'dispatched') {
      if (target.expiresAt.getTime() < Date.now()) {
        await this.markExpired(target.id);
      }
      return;
    }
    if (target.state !== 'accepted' && target.state !== 'running') return;
    const { count } = await this.prisma.activityTarget.updateMany({
      where: { id: commandId, state: target.state },
      data: {
        state: 'unconfirmed',
        finishedAt: new Date(),
        error: UNCONFIRMED,
      },
    });
    if (count === 0) return;
    this.stopCheck(commandId);
    const lost: ResultPayload = {
      state: 'failed',
      error: { code: 'interrupted', message: UNCONFIRMED },
    };
    // Adoption is retried from the console; an opening sharing may have started, so it is closed.
    if (target.activity.type === 'adopt') {
      await this.updateDevice(target, 'failed', lost);
    }
    await this.endSession(target, lost);
    this.changed(deviceId);
    void this.realign(null, [deviceId]);
  }

  /**
   * Asks an online agent that can answer (capability command_query) what it knows of the device's open commands:
   * final results it kept come back and are saved like any result. Read only on the agent: nothing runs again.
   */
  async query(deviceId: string): Promise<void> {
    const last = this.queried.get(deviceId);
    if (last !== undefined && Date.now() - last < QUERY_GAP_MS) return;
    try {
      const targets = await this.prisma.activityTarget.findMany({
        where: {
          deviceId,
          state: { in: OPEN },
          device: { presence: 'online', capabilities: { has: QUERY } },
        },
        orderBy: { updatedAt: 'asc' },
        take: 50,
        select: { id: true },
      });
      if (targets.length === 0) return;
      this.queried.set(deviceId, Date.now());
      await this.control(deviceId, 'command.query', randomUUID(), {
        commandIds: targets.map((target) => target.id),
      });
    } catch (error) {
      this.logger.error(`Query to ${deviceId} failed: ${String(error)}`);
    }
  }

  /**
   * After every connection to the broker, also when the agents stay connected: answers published while the server was
   * away and not kept by the broker (session expired or lost) are asked again.
   */
  async recover(): Promise<void> {
    const devices = await this.prisma.device
      .findMany({
        where: {
          presence: 'online',
          capabilities: { has: QUERY },
          targets: { some: { state: { in: OPEN } } },
        },
        select: { id: true },
      })
      .catch((error: unknown) => {
        this.logger.error(`Recovery failed: ${String(error)}`);
        return [];
      });
    for (const { id } of devices) await this.query(id);
  }

  /** result.ack: the final result of the command is saved, the agent may forget it. Never awaited (see applyResult). */
  private ack(deviceId: string, commandId: string): void {
    void this.prisma.device
      .count({ where: { id: deviceId, capabilities: { has: QUERY } } })
      .then((capable) =>
        capable
          ? this.control(deviceId, 'result.ack', commandId, {})
          : undefined,
      )
      .catch((error: unknown) =>
        this.logger.warn(`Ack of ${commandId} not sent: ${String(error)}`),
      );
  }

  private async control(
    deviceId: string,
    type: 'result.ack' | 'command.query',
    commandId: string,
    payload: Record<string, never> | { commandIds: string[] },
  ): Promise<void> {
    const now = Date.now();
    const message = {
      schemaVersion: 1,
      messageId: randomUUID(),
      type,
      commandId,
      timestamp: new Date(now).toISOString(),
      expiresAt: new Date(now + CONTROL_TTL_S * 1000).toISOString(),
      payload,
    } as CommandMessage;
    await this.mqtt.client.publishAsync(
      `thinme/v1/devices/${deviceId}/command`,
      JSON.stringify(message),
      { qos: 1, properties: { messageExpiryInterval: CONTROL_TTL_S } },
    );
  }

  /** Checks a command still in progress later, each time after twice as long (bounded): no fleet-wide polling. */
  private checkLater(targetId: string, ms: number): void {
    if (this.checks.has(targetId)) return;
    const timer = setTimeout(() => {
      this.checks.delete(targetId);
      void this.prisma.activityTarget
        .findUnique({
          where: { id: targetId },
          select: { deviceId: true, state: true },
        })
        .then(async (target) => {
          if (!target || !['accepted', 'running'].includes(target.state))
            return;
          await this.query(target.deviceId);
          this.checkLater(targetId, Math.min(ms * 2, PROGRESS_CHECK_MAX_MS));
        })
        .catch((error: unknown) =>
          this.logger.error(`Check of ${targetId} failed: ${String(error)}`),
        );
    }, ms);
    this.checks.set(targetId, timer);
  }

  private stopCheck(targetId: string): void {
    clearTimeout(this.checks.get(targetId));
    this.checks.delete(targetId);
  }

  async list(
    query: ListActivitiesQuery,
  ): Promise<{ total: number; rows: ActivitySummary[] }> {
    const where = query.deviceId
      ? { targets: { some: { deviceId: query.deviceId } } }
      : {};
    const [total, activities] = await this.prisma.$transaction([
      this.prisma.activity.count({ where }),
      this.prisma.activity.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...page(query),
        include: {
          targets: {
            include: { device: { select: { id: true, name: true } } },
            orderBy: { device: { name: 'asc' } },
          },
        },
      }),
    ]);
    const actors = await this.prisma.user.findMany({
      where: { id: { in: activities.flatMap((a) => a.actorId ?? []) } },
      select: { id: true, name: true },
    });
    return {
      total,
      rows: activities.map((activity) => ({
        id: activity.id,
        type: activity.type,
        actor: actors.find((actor) => actor.id === activity.actorId) ?? null,
        createdAt: activity.createdAt.toISOString(),
        targets: activity.targets.map((target) => ({
          id: target.id,
          device: target.device,
          revision: target.revision,
          state: target.state,
          phase: target.phase,
          error: target.error,
          acceptedAt: target.acceptedAt?.toISOString() ?? null,
          finishedAt: target.finishedAt?.toISOString() ?? null,
          updatedAt: target.updatedAt.toISOString(),
        })),
      })),
    };
  }

  private inSerial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.serial.then(task, task);
    this.serial = run.catch(() => undefined);
    return run;
  }

  private async send(id: string): Promise<void> {
    const target = await this.prisma.activityTarget.findUniqueOrThrow({
      where: { id },
      include: { activity: true, device: true },
    });
    this.watch(target);
    const { device } = target;
    const { type } = target.activity;
    // Saved again since the target was created: the command carries what is desired now.
    if (carriesConfig(type) && target.revision !== device.desiredRevision) {
      await this.prisma.activityTarget.update({
        where: { id },
        data: { revision: device.desiredRevision },
      });
    }
    // mqtt.js would queue it and send it after a reconnect, maybe late: it expires instead.
    if (!this.mqtt.connected) throw new Error('broker not connected');
    const envelope = {
      schemaVersion: 1,
      messageId: randomUUID(),
      commandId: id,
      timestamp: new Date().toISOString(),
      expiresAt: target.expiresAt.toISOString(),
    } as const;
    const message: CommandMessage = isPower(type)
      ? { ...envelope, type: POWER[type].message, payload: {} }
      : type === 'assist_open'
        ? { ...envelope, type: 'assist.open', payload: await this.assist(id) }
        : type === 'assist_close'
          ? { ...envelope, type: 'assist.close', payload: {} }
          : type === 'agent_update'
            ? {
                ...envelope,
                type: 'agent.update',
                payload: {
                  version: target.activity.packageVersion!,
                  sha256: target.activity.packageSha256!,
                },
              }
            : {
                ...envelope,
                type: MESSAGE_TYPE[type],
                revision: device.desiredRevision,
                payload: {
                  config: device.desiredConfig as ConfigValues,
                  ...(device.desiredCredentials !== null && {
                    credentials:
                      device.desiredCredentials as unknown as Credentials,
                  }),
                },
              };
    const ttl = Math.ceil((target.expiresAt.getTime() - Date.now()) / 1000);
    if (ttl <= 0) throw new Error('already expired');
    await this.mqtt.client.publishAsync(
      `thinme/v1/devices/${device.id}/command`,
      JSON.stringify(message),
      { qos: 1, properties: { messageExpiryInterval: ttl } },
    );
    await this.prisma.activityTarget.updateMany({
      where: { id, state: 'queued' },
      data: { state: 'dispatched' },
    });
  }

  private async assist(targetId: string) {
    const { viewOnly, password } =
      await this.prisma.remoteSession.findUniqueOrThrow({
        where: { targetId },
      });
    if (password === null) throw new Error('assistance session ended');
    return { viewOnly, username: ASSIST_USER, password };
  }

  /** Expires the command `ANSWER_GRACE_MS` after its deadline, or after `from`. */
  private watch(
    { id, expiresAt }: { id: string; expiresAt: Date },
    from = expiresAt.getTime(),
  ): void {
    const timer = setTimeout(
      () => {
        this.timers.delete(timer);
        this.expire(id).catch((error: unknown) =>
          this.logger.error(`Expiry of command ${id}: ${String(error)}`),
        );
      },
      Math.max(0, from + ANSWER_GRACE_MS - Date.now()),
    );
    this.timers.add(timer);
  }

  /**
   * Not accepted in time: the agent will not start it either, it checks the same deadline. An agent that can answer is
   * asked first, once: its acceptance may have been lost, and its answer settles the command (unknown() expires it).
   */
  private async expire(id: string): Promise<void> {
    if (!this.asked.has(id)) {
      const target = await this.prisma.activityTarget.findFirst({
        where: {
          id,
          state: { in: ['queued', 'dispatched'] },
          device: { presence: 'online', capabilities: { has: QUERY } },
        },
        select: { deviceId: true, expiresAt: true },
      });
      if (target) {
        this.asked.add(id);
        this.queried.delete(target.deviceId);
        await this.query(target.deviceId);
        this.watch({ id, expiresAt: target.expiresAt }, Date.now());
        return;
      }
    }
    await this.markExpired(id);
  }

  private async markExpired(id: string): Promise<void> {
    this.asked.delete(id);
    const { count } = await this.prisma.activityTarget.updateMany({
      where: { id, state: { in: ['queued', 'dispatched'] } },
      data: {
        state: 'expired',
        finishedAt: new Date(),
        error: 'Il dispositivo non ha risposto entro la scadenza.',
      },
    });
    if (count === 0) return;
    const target = await this.prisma.activityTarget.findUniqueOrThrow({
      where: { id },
      include: { activity: true },
    });
    await this.updateDevice(target, 'expired', { state: 'expired' });
    await this.endSession(target, { state: 'expired' });
    this.changed(target.deviceId);
    // The push was lost (e.g. the link dropped before the broker noticed): the device may be back by now. Not awaited:
    // unknown() runs in the result queue.
    void this.realign(null, [target.deviceId]);
  }

  /**
   * What an outcome says about the device: lifecycle for adoption, configuration revisions for a configuration,
   * nothing for a reboot.
   */
  private async updateDevice(
    target: Target,
    state: ResultState,
    result: ResultPayload,
  ): Promise<void> {
    const { deviceId: id, revision } = target;
    if (revision === null) return;
    const { device } = this.prisma;
    // Any answer but expired means the agent got it, also when its `accepted` was lost.
    if (state !== 'expired') {
      await device.updateMany({
        where: { id, receivedRevision: { lt: revision } },
        data: { receivedRevision: revision },
      });
    }
    if (target.activity.type === 'adopt') {
      // Only the latest adoption speaks for the device: a late answer to an earlier one does not.
      const latest = await this.prisma.activityTarget.findFirst({
        where: { deviceId: id, activity: { type: 'adopt' } },
        orderBy: { activity: { createdAt: 'desc' } },
        select: { id: true },
      });
      if (latest?.id !== target.id) return;
      await device.updateMany({
        where: { id, enrollment: { in: ['adopting', 'failed'] } },
        data:
          state === 'succeeded'
            ? {
                enrollment: 'adopted',
                appliedRevision: revision,
                configError: null,
                pendingReboot: result.pendingReboot ?? false,
                pendingLogout: result.pendingLogout ?? false,
              }
            : {
                enrollment:
                  state === 'failed' || state === 'expired'
                    ? 'failed'
                    : 'adopting',
              },
      });
    } else if (state === 'succeeded') {
      await device.updateMany({
        where: { id, appliedRevision: { lte: revision } },
        data: {
          appliedRevision: revision,
          configError: null,
          pendingReboot: result.pendingReboot ?? false,
          pendingLogout: result.pendingLogout ?? false,
        },
      });
    } else if (state === 'failed' && result.error?.code !== 'stale_revision') {
      await device.updateMany({
        where: { id, appliedRevision: { lte: revision } },
        data: { configError: result.error!.message },
      });
    }
  }

  /**
   * A session ends when its opening fails or expires, or once the agent closed the assistance. An opened one
   * waits for its viewer and has a maximum duration.
   */
  private async endSession(target: Target, { state, error }: ResultPayload) {
    const { type } = target.activity;
    if (
      type === 'assist_open' &&
      state === 'failed' &&
      !UNTOUCHED.includes(error?.code ?? '')
    ) {
      // Failed or interrupted (agent restart) while sharing was being set up: GRD may be listening, a close follows.
      await this.revoke({ targetId: target.id }, 'failed');
    } else if (
      type === 'assist_open' &&
      (state === 'failed' || state === 'expired')
    ) {
      await this.finishSessions({ targetId: target.id }, 'failed');
    } else if (type === 'assist_close' && state === 'succeeded') {
      await this.finishSessions({ deviceId: target.deviceId }, 'closed');
    } else if (type === 'assist_open' && state === 'succeeded') {
      const { id } = await this.prisma.remoteSession.findUniqueOrThrow({
        where: { targetId: target.id },
      });
      this.expectViewer(id, VIEWER_CONNECT_MS, 'timeout');
      this.later(ASSIST_MAX_MS, () => this.endAssist(id, 'timeout'));
    }
  }

  private later(ms: number, task: () => Promise<unknown>): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      task().catch((error: unknown) =>
        this.logger.error(`Assistance timer: ${String(error)}`),
      );
    }, ms);
    this.timers.add(timer);
  }

  private changed(deviceId: string): void {
    this.events.next({ type: 'activity.changed', data: {} });
    this.events.next({ type: 'device.changed', data: { id: deviceId } });
  }
}
