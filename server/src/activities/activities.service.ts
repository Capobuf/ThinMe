import { randomBytes, randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { ConfigValues } from '../config/config-schema.js';
import { ConsoleEvents } from '../events.js';
import type {
  Activity,
  ActivityTarget,
  Prisma,
} from '../generated/prisma/client.js';
import { page } from '../list-query.js';
import { MqttService } from '../mqtt.service.js';
import { PrismaService } from '../prisma.service.js';
import {
  type CommandMessage,
  type Credentials,
  type ResultMessage,
  type ResultState,
  validateResultMessage,
} from '../protocol.js';
import type { ListActivitiesQuery } from './activities.dto.js';
import type {
  ActivityRef,
  ActivitySummary,
  ActivityType,
  TargetState,
} from './activities.types.js';

/** How long a command may wait for its device: MQTT message expiry and the agent's own deadline. */
const COMMAND_TTL_S = 60;
// Past the deadline the agent's acceptance may still be on its way.
const ANSWER_GRACE_MS = 30_000;
const MAX_RESULT_BYTES = 16 * 1024;
const OPEN: TargetState[] = ['queued', 'dispatched', 'accepted', 'running'];
/**
 * States only move forward, so duplicate and late answers change nothing. The server's own timeout
 * (expired) is a guess: an answer from the agent proving it started wins over it.
 */
const RANK: Record<TargetState, number> = {
  queued: 0,
  dispatched: 1,
  expired: 2,
  accepted: 3,
  running: 4,
  succeeded: 5,
  failed: 5,
};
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
} as const;
type PowerType = keyof typeof POWER;
const isPower = (type: ActivityType): type is PowerType => type in POWER;
const carriesConfig = (type: ActivityType) =>
  type === 'adopt' || type === 'config_apply';
/** User name of the GNOME Remote Desktop credential; the password is generated for each session. */
const ASSIST_USER = 'thinme';
const ASSIST = 'il comando di assistenza';

type Target = ActivityTarget & { activity: Activity };

/**
 * Commands to devices (SPEC 12.6): each target is saved before it is published, published once with
 * QoS 1 and an expiry, never retained and never re-sent; the agent's answers move it forward.
 * Only `succeeded` means the agent verified the result.
 */
@Injectable()
export class ActivitiesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ActivitiesService.name);
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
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

  onModuleDestroy(): void {
    for (const timer of this.timers) clearTimeout(timer);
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
  ): Promise<{ activityId: string; targetIds: string[] }> {
    const expiresAt = new Date(Date.now() + COMMAND_TTL_S * 1000);
    const power = isPower(type);
    const activity = await tx.activity.create({
      data: {
        type,
        actorId,
        targets: {
          create: devices.map((device) => ({
            deviceId: device.id,
            revision: carriesConfig(type) ? device.desiredRevision : null,
            // What the device runs now: a reboot or agent restart succeeds only from another one.
            bootId: power ? device.bootId : null,
            sessionId: power ? device.sessionId : null,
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
      const devices = await this.prisma.device.findMany({
        where: {
          id: deviceIds && { in: deviceIds },
          enrollment: 'adopted',
          presence: 'online',
          targets: { none: { state: { in: OPEN } } },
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
          const device = await tx.device.findUnique({
            where: { id: deviceId },
            include: { targets: { where: { state: { in: OPEN } } } },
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
          if (device.targets.length > 0) {
            throw new ConflictException(
              'Un comando per questo dispositivo è già in corso.',
            );
          }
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
   * Riavvia, Spegni, Riavvia agent (SPEC 12.6): only an adopted, online device whose agent can do it, with no
   * command in progress. The configuration revisions and the lifecycle stay as they are.
   */
  power(
    actorId: string,
    deviceId: string,
    type: PowerType,
  ): Promise<ActivityRef> {
    const { message, name } = POWER[type];
    return this.inSerial(async () => {
      const { activityId, targetIds } = await this.prisma.$transaction(
        async (tx) => {
          const device = await this.ready(tx, deviceId, type, name);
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
          const device = await this.ready(tx, deviceId, 'assist', ASSIST);
          const mode =
            (device.desiredConfig as ConfigValues | null)?.['assist.mode'] ??
            'disabled';
          if (mode === 'disabled') {
            throw new ForbiddenException(
              'La configurazione del dispositivo non consente l’assistenza remota.',
            );
          }
          const open = await tx.remoteSession.count({
            where: { deviceId, endedAt: null },
          });
          if (open > 0) {
            throw new ConflictException(
              'Una sessione di assistenza è già aperta su questo dispositivo.',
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
   * Ends the assistance on the device. Also without a session on record: the agent's close is idempotent and
   * also stops a sharing the server no longer knows about (e.g. opened after the server's own timeout).
   */
  closeAssist(actorId: string, deviceId: string): Promise<ActivityRef> {
    return this.inSerial(async () => {
      const { activityId, targetIds } = await this.prisma.$transaction(
        async (tx) => {
          const device = await this.ready(tx, deviceId, 'assist', ASSIST);
          await tx.auditEvent.create({
            data: { actorId, action: 'assist.close', targetId: deviceId },
          });
          return this.create(tx, 'assist_close', actorId, [device]);
        },
      );
      await this.dispatch(targetIds);
      return { activityId };
    });
  }

  /** GNOME Remote Desktop does not survive a reboot: a hello from another boot ends the device's session. */
  async booted(deviceId: string, bootId: string): Promise<void> {
    await this.prisma.remoteSession.updateMany({
      where: { deviceId, endedAt: null, bootId: { not: bootId } },
      data: { endedAt: new Date(), password: null },
    });
  }

  /** An adopted, online device whose agent announces the capability, with no command in progress. */
  private async ready(
    tx: Prisma.TransactionClient,
    deviceId: string,
    capability: string,
    name: string,
  ) {
    const device = await tx.device.findUnique({
      where: { id: deviceId },
      include: { targets: { where: { state: { in: OPEN } } } },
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
        `L’agent di questo dispositivo non supporta ${name}: va aggiornato.`,
      );
    }
    if (device.targets.length > 0) {
      throw new ConflictException(
        'Un comando per questo dispositivo è già in corso.',
      );
    }
    return device;
  }

  /**
   * A device that goes offline proves no shutdown (SPEC 12.6): one the agent did not confirm stays open and says
   * that its outcome cannot be confirmed until the agent reports it.
   */
  async disconnected(deviceId: string): Promise<void> {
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

  /** An answer on a device's own result topic: `deviceId` comes from the topic, never from the payload. */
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
    const { commandId } = message;
    let result = message.payload;
    const target = await this.prisma.activityTarget.findFirst({
      where: { id: commandId, deviceId },
      include: {
        activity: true,
        device: { select: { bootId: true, sessionId: true } },
      },
    });
    if (!target) {
      this.logger.warn(
        `Result for unknown command ${commandId} of ${deviceId}`,
      );
      return;
    }
    // The agent reports a reboot from the next boot and an agent restart from the new process, after the hello
    // of that connection (same queue).
    const unverified =
      result.state !== 'succeeded'
        ? null
        : target.activity.type === 'reboot' &&
            (!target.device.bootId || target.device.bootId === target.bootId)
          ? 'Il dispositivo non ha annunciato un nuovo avvio.'
          : target.activity.type === 'agent_restart' &&
              (!target.device.sessionId ||
                target.device.sessionId === target.sessionId)
            ? 'L’agent non si è ricollegato con una nuova sessione.'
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
      return;
    }
    const now = new Date();
    const done = state !== 'accepted' && state !== 'running';
    await this.prisma.activityTarget.update({
      where: { id: commandId },
      data: {
        state,
        phase: result.phase ?? target.phase,
        error: result.error?.message ?? null,
        acceptedAt: target.acceptedAt ?? (state === 'expired' ? null : now),
        finishedAt: done ? now : null,
      },
    });
    await this.updateDevice(target, state, result);
    await this.endSession(target, state);
    this.changed(deviceId);
    // Not after the agent's own `expired` (e.g. its clock is ahead): the same push would expire again at once.
    if (done && state !== 'expired') await this.realign(null, [deviceId]);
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

  private watch({ id, expiresAt }: { id: string; expiresAt: Date }): void {
    const timer = setTimeout(
      () => {
        this.timers.delete(timer);
        this.expire(id).catch((error: unknown) =>
          this.logger.error(`Expiry of command ${id}: ${String(error)}`),
        );
      },
      Math.max(0, expiresAt.getTime() + ANSWER_GRACE_MS - Date.now()),
    );
    this.timers.add(timer);
  }

  /** Not accepted in time: the agent will not start it either, it checks the same deadline. */
  private async expire(id: string): Promise<void> {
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
    await this.endSession(target, 'expired');
    this.changed(target.deviceId);
    // The push was lost (e.g. the link dropped before the broker noticed): the device may be back by now.
    await this.realign(null, [target.deviceId]);
  }

  /**
   * What an outcome says about the device: lifecycle for adoption, configuration revisions for a configuration,
   * nothing for a reboot.
   */
  private async updateDevice(
    target: Target,
    state: ResultState,
    result: ResultMessage['payload'],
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

  /** A session ends when its opening fails or expires, or once the agent closed the assistance. */
  private async endSession(target: Target, state: ResultState) {
    const { type } = target.activity;
    if (type === 'assist_open' && (state === 'failed' || state === 'expired')) {
      await this.prisma.remoteSession.updateMany({
        where: { targetId: target.id, endedAt: null },
        data: { endedAt: new Date(), password: null },
      });
    } else if (type === 'assist_close' && state === 'succeeded') {
      await this.prisma.remoteSession.updateMany({
        where: { deviceId: target.deviceId, endedAt: null },
        data: { endedAt: new Date(), password: null },
      });
    }
  }

  private changed(deviceId: string): void {
    this.events.next({ type: 'activity.changed', data: {} });
    this.events.next({ type: 'device.changed', data: { id: deviceId } });
  }
}
