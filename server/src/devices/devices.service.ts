import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ActivitiesService } from '../activities/activities.service.js';
import { loadTree, resolveDevice, type Tree } from '../config/tree.js';
import { DYNSEC_RESPONSE_TOPIC, dynsec } from '../dynsec.js';
import { ConsoleEvents } from '../events.js';
import { MqttService } from '../mqtt.service.js';
import { PrismaService } from '../prisma.service.js';
import { validateStatusMessage } from '../protocol.js';
import type { Device, Prisma } from '../generated/prisma/client.js';
import type { ConfigValues } from '../config/config-schema.js';
import type { NamedRef } from '../config/config.types.js';
import {
  type AssistSummary,
  type DeviceLogsSummary,
  type DeviceSummary,
  EDITABLE,
  type Hardware,
  type Inventory,
  type LogEntry,
  type RdpStatus,
  type StatusLogs,
} from './devices.types.js';
import { DEVICE_ROLE, ensureRoles, PENDING_ROLE } from './provisioning.js';

const DEVICE_TOPIC = /^thinme\/v1\/devices\/([0-9a-f-]{36})\/(status|result)$/;
/** Approved devices: they have the device role on the broker. */
export const MANAGED: Device['enrollment'][] = [
  'registered',
  'adopting',
  'adopted',
  'failed',
];
/** Lifecycle states with a broker identity: their messages count. */
const CONNECTED: Device['enrollment'][] = ['pending', ...MANAGED];
// An inventory with many interfaces is the largest status message.
const MAX_STATUS_BYTES = 64 * 1024;
const RESYNC_DELAY_MS = 5_000;
// Budget of a log snapshot's entries, as JSON (status.logs).
const MAX_LOG_BYTES = 32 * 1024;
const MAX_LOG_ENTRIES = 100;
const LOG_TYPES = ['logs_read', 'logs_follow'] as const;
// How long the agent sends new events after a logs.follow (protocol/v1/command.schema.json).
const FOLLOW_MS = 5 * 60_000;
const entryBytes = (entry: LogEntry) =>
  Buffer.byteLength(JSON.stringify(entry)) + 1;
// The device's assistance session not ended yet and its latest agent update, for its summary.
const WITH_SESSION = {
  remoteSessions: {
    where: { endedAt: null },
    include: { target: { select: { state: true } } },
  },
  targets: {
    where: { activity: { type: 'agent_update' } },
    orderBy: { activity: { createdAt: 'desc' } },
    take: 1,
    select: {
      state: true,
      error: true,
      activity: { select: { packageVersion: true } },
    },
  },
} satisfies Prisma.DeviceInclude;
type DeviceWithSession = Prisma.DeviceGetPayload<{
  include: typeof WITH_SESSION;
}>;

interface BrokerClient {
  username: string;
  roles: { rolename: string }[];
  connections: unknown[];
}

/**
 * Presence comes from live hello and will (LWT) messages; after every connection to the broker it is
 * reconciled with the broker's list of connected clients. Retained status only refreshes details.
 * Command results go to ActivitiesService through the same queue, so they follow the device's hello.
 */
@Injectable()
export class DevicesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DevicesService.name);
  // MQTT events are applied one at a time, in arrival order.
  private queue = Promise.resolve();
  private resync?: ReturnType<typeof setTimeout>;
  private redelivery?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mqtt: MqttService,
    private readonly activities: ActivitiesService,
    private readonly events: ConsoleEvents,
  ) {}

  onModuleInit(): void {
    const { client } = this.mqtt;
    client.on('connect', () => void this.sync());
    client.on('close', () => {
      if (!client.disconnecting) {
        void this.enqueue('mark unknown', () => this.markUnknown());
      }
    });
    client.on('message', (topic, payload, packet) => {
      const [, deviceId, kind] = DEVICE_TOPIC.exec(topic) ?? [];
      if (kind === 'status') {
        void this.enqueue('status', () =>
          this.applyStatus(deviceId!, payload, packet.retain),
        );
      }
    });
    // MQTT.js sends the PUBACK of a message once this calls back (SPEC 12.6): a result is acknowledged to the broker
    // only after it is saved, otherwise the broker sends it again on the next connection of this session. The receive
    // loop waits meanwhile, so nothing in a result's task may wait for an MQTT answer (PUBACK, dynsec).
    client.handleMessage = (packet, done) => {
      const [, deviceId, kind] = DEVICE_TOPIC.exec(packet.topic) ?? [];
      if (kind !== 'result') return done();
      void this.enqueue('result', () =>
        this.activities.applyResult(deviceId!, packet.payload as Buffer),
      ).then((saved) => {
        if (saved) return done();
        done(new Error('result not saved'));
        this.redeliver();
      });
    };
  }

  onModuleDestroy(): Promise<void> {
    clearTimeout(this.resync);
    clearTimeout(this.redelivery);
    return this.queue;
  }

  /**
   * Pending requests and devices; rejected requests and removed devices are kept only for the record. A request
   * recognised as a reinstallation of an offline device is shown in that device's row (withReplacements).
   */
  async list(): Promise<DeviceSummary[]> {
    const devices = await this.prisma.device.findMany({
      where: { enrollment: { notIn: ['rejected', 'removed'] } },
      orderBy: { name: 'asc' },
      include: WITH_SESSION,
    });
    return withReplacements(await this.summaries(devices));
  }

  async get(id: string): Promise<DeviceSummary> {
    const device = await this.prisma.device.findUnique({
      where: { id },
      include: WITH_SESSION,
    });
    if (!device) throw new NotFoundException('Dispositivo non trovato.');
    return (await this.summaries([device]))[0]!;
  }

  /** Scheda Log: the latest snapshot and the latest request (admins and technicians only). */
  async logs(id: string): Promise<DeviceLogsSummary> {
    const device = await this.prisma.device.findUnique({
      where: { id },
      select: {
        logs: true,
        targets: {
          where: { activity: { type: { in: [...LOG_TYPES] } } },
          orderBy: { activity: { createdAt: 'desc' } },
          take: 1,
          include: { activity: { select: { createdAt: true, type: true } } },
        },
      },
    });
    if (!device) throw new NotFoundException('Dispositivo non trovato.');
    const { logs, targets } = device;
    const request = targets[0];
    const follow = request?.activity.type === 'logs_follow';
    return {
      snapshot: logs && {
        requestedAt: logs.requestedAt.toISOString(),
        receivedAt: logs.receivedAt.toISOString(),
        truncated: logs.truncated,
        omitted: logs.omitted,
        entries: logs.entries as LogEntry[],
      },
      request: request
        ? {
            activityId: request.activityId,
            state: request.state,
            error: request.error,
            createdAt: request.activity.createdAt.toISOString(),
            follow,
            followUntil:
              follow && !['failed', 'expired'].includes(request.state)
                ? new Date(
                    request.activity.createdAt.getTime() + FOLLOW_MS,
                  ).toISOString()
                : null,
          }
        : null,
    };
  }

  private async summaries(
    devices: DeviceWithSession[],
  ): Promise<DeviceSummary[]> {
    const tree = await loadTree(this.prisma);
    const operators = await this.prisma.user.findMany({
      where: {
        id: {
          in: devices.flatMap((d) => d.remoteSessions[0]?.operatorId ?? []),
        },
      },
      select: { id: true, name: true },
    });
    return devices.map((device) => summary(device, tree, operators));
  }

  /** Rinomina: only the name shown in ThinMe; hostname, identity and configuration stay, nothing is sent. */
  async rename(actorId: string, id: string, name: string): Promise<void> {
    const device = await this.prisma.device.findUnique({ where: { id } });
    if (!device) throw new NotFoundException('Dispositivo non trovato.');
    if (device.name === name) return;
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.device.updateMany({
        where: { id, enrollment: { in: EDITABLE } },
        data: { name },
      });
      if (count === 0) {
        throw new ConflictException(
          'Il dispositivo non si può rinominare nello stato attuale.',
        );
      }
      await tx.auditEvent.create({
        data: { actorId, action: 'device.rename', targetId: id },
      });
    });
    this.changed(id);
  }

  changed(id?: string): void {
    this.events.next({ type: 'device.changed', data: id ? { id } : {} });
  }

  /** Runs the task after the earlier ones; false if it failed. */
  private enqueue(name: string, task: () => Promise<void>): Promise<boolean> {
    const run = this.queue.then(task).then(
      () => true,
      (error: unknown) => {
        this.logger.error(`Presence ${name} failed: ${String(error)}`);
        // A lost write would stay wrong until the device reconnects: resync from the broker instead. A result that was not
        // saved comes again from the broker (redeliver).
        if (name !== 'result') this.resyncLater();
        return false;
      },
    );
    this.queue = run.then(() => undefined);
    return run;
  }

  private resyncLater(): void {
    if (this.resync || !this.mqtt.connected) return;
    this.resync = setTimeout(() => {
      this.resync = undefined;
      void this.sync();
    }, RESYNC_DELAY_MS);
  }

  /**
   * A result that could not be saved (e.g. the database is down) has no PUBACK: the broker sends it again only on a new
   * connection of the session, so the connection is dropped after a pause and MQTT.js reconnects to the same session.
   */
  private redeliver(): void {
    if (this.redelivery) return;
    const { stream } = this.mqtt.client;
    this.redelivery = setTimeout(() => {
      this.redelivery = undefined;
      if (this.mqtt.client.stream === stream) stream.destroy();
    }, RESYNC_DELAY_MS);
  }

  /**
   * After every connection: subscriptions, roles, presence from the broker, then pending pushes and checks of open
   * commands. Not in the queue: its dynsec answers come through the receive loop, which a result's task may hold.
   */
  private async sync(): Promise<void> {
    const { client } = this.mqtt;
    try {
      await client.subscribeAsync(
        [
          'thinme/v1/devices/+/status',
          'thinme/v1/devices/+/result',
          DYNSEC_RESPONSE_TOPIC,
        ],
        { qos: 1 },
      );
      // Given the manager role just now: the broker is closing this connection, and the reconnection syncs.
      if (await ensureRoles(client)) return;
      const listedAt = new Date();
      const { clients } = await dynsec<{ clients: BrokerClient[] }>(client, {
        command: 'listClients',
        verbose: true,
      });
      if (
        !(await this.enqueue('reconcile', () =>
          this.reconcile(clients, listedAt),
        ))
      )
        return;
    } catch (error) {
      this.logger.error(`Presence sync failed: ${String(error)}`);
      this.resyncLater();
      return;
    }
    // Changes saved while the server or the broker was away, and answers that may have been lost meanwhile.
    void this.activities.realign(null);
    void this.activities.recover();
  }

  private async applyStatus(
    deviceId: string,
    payload: Buffer,
    retained: boolean,
  ): Promise<void> {
    if (payload.length === 0) return; // a retained status being cleared
    let message: unknown;
    try {
      if (payload.length > MAX_STATUS_BYTES) throw new Error('too large');
      message = JSON.parse(payload.toString('utf8'));
    } catch (error) {
      this.logger.warn(`Rejected status from ${deviceId}: ${String(error)}`);
      return;
    }
    if (!validateStatusMessage(message)) {
      this.logger.warn(
        `Rejected status from ${deviceId}: ${JSON.stringify(validateStatusMessage.errors)}`,
      );
      return;
    }
    if (message.type === 'status.rdp') {
      await this.applyRdp(deviceId, message.payload);
      return;
    }
    if (message.type === 'status.inventory') {
      await this.applyInventory(deviceId, message.payload);
      return;
    }
    if (message.type === 'status.logs') {
      await this.applyLogs(deviceId, message.payload);
      return;
    }
    // Retained status may predate a broker restart: it never sets presence, reconcile() does.
    if (retained && message.type === 'status.offline') return;
    const now = new Date();
    const presence = retained
      ? {}
      : ({
          presence: message.type === 'status.hello' ? 'online' : 'offline',
          presenceChangedAt: now,
          lastSeenAt: now,
        } as const);
    const hello = message.type === 'status.hello' ? message.payload : null;
    // The agent's own state counts only when live: a retained hello may predate later results.
    const agentState = hello &&
      !retained && {
        appliedRevision: hello.appliedRevision,
        pendingReboot: hello.pendingReboot,
        pendingLogout: hello.pendingLogout,
      };
    const { count } = await this.prisma.device.updateMany({
      // Rejected and revoked devices have no broker identity: a late message must not bring them back.
      where: { id: deviceId, enrollment: { in: CONNECTED } },
      data: hello
        ? {
            ...presence,
            ...agentState,
            agentVersion: hello.agentVersion,
            bootId: hello.bootId,
            sessionId: hello.sessionId,
            hostname: hello.hostname,
            osName: hello.osName,
            addresses: hello.addresses,
            capabilities: hello.capabilities,
            // Agents before 0.9 do not send it: the backfilled value stays.
            ...(hello.hardware && { hardware: hello.hardware }),
          }
        : presence,
    });
    if (count === 0) {
      this.logger.warn(`Status from unknown or revoked device ${deviceId}`);
      return;
    }
    // Adopted by its own account, also when the final result was lost (e.g. the server was restarting).
    if (agentState && hello.adopted) {
      await this.prisma.device.updateMany({
        where: { id: deviceId, enrollment: { in: ['adopting', 'failed'] } },
        data: { enrollment: 'adopted' },
      });
    }
    if (agentState) await this.activities.booted(deviceId, hello.bootId);
    this.changed(deviceId);
    // Not awaited: they publish, and the queue must never wait for an MQTT answer (handleMessage).
    if (agentState) {
      void this.activities.realign(null, [deviceId]);
      void this.activities.query(deviceId);
    }
    if (!hello) await this.activities.disconnected(deviceId);
  }

  /**
   * The latest RDP state wins: the agent sends it on every change and again on every connection. It can
   * arrive before the adoption's result, so an adopting device keeps it too.
   */
  private async applyRdp(deviceId: string, rdp: RdpStatus): Promise<void> {
    const { count } = await this.prisma.device.updateMany({
      where: { id: deviceId, enrollment: { in: ['adopting', 'adopted'] } },
      data: { rdp: { ...rdp, receivedAt: new Date().toISOString() } },
    });
    if (count > 0) this.changed(deviceId);
  }

  /** Only the latest snapshot is kept: no history, no change detection. */
  private async applyInventory(
    deviceId: string,
    inventory: Inventory,
  ): Promise<void> {
    const { count } = await this.prisma.device.updateMany({
      where: { id: deviceId, enrollment: { in: CONNECTED } },
      data: {
        inventory: { ...inventory, receivedAt: new Date().toISOString() },
      },
    });
    if (count > 0) this.changed(deviceId);
  }

  /**
   * A snapshot counts only as the answer to a logs.read or logs.follow of this device; the answer to an older request
   * never replaces a newer one, and a follow's new events only extend its own snapshot. Its content is never logged
   * or sent with console events.
   */
  private async applyLogs(deviceId: string, logs: StatusLogs): Promise<void> {
    const target = await this.prisma.activityTarget.findFirst({
      where: {
        id: logs.commandId,
        deviceId,
        activity: {
          type: logs.follow ? 'logs_follow' : { in: [...LOG_TYPES] },
        },
      },
      include: { activity: { select: { createdAt: true } } },
    });
    if (!target) {
      this.logger.warn(`Rejected logs from ${deviceId}: no matching request`);
      return;
    }
    if (Buffer.byteLength(JSON.stringify(logs.entries)) > MAX_LOG_BYTES) {
      this.logger.warn(`Rejected logs from ${deviceId}: over the budget`);
      return;
    }
    if (logs.follow) {
      await this.followLogs(deviceId, target.id, logs);
      return;
    }
    const requestedAt = target.activity.createdAt;
    const data = {
      targetId: target.id,
      requestedAt,
      receivedAt: new Date(),
      truncated: logs.truncated,
      omitted: logs.omitted,
      entries: logs.entries,
    };
    let { count } = await this.prisma.deviceLogs.updateMany({
      where: { deviceId, requestedAt: { lte: requestedAt } },
      data,
    });
    if (count === 0) {
      // No snapshot yet, or a newer one: skipDuplicates keeps the newer one.
      ({ count } = await this.prisma.deviceLogs.createMany({
        data: { deviceId, ...data },
        skipDuplicates: true,
      }));
    }
    if (count > 0) this.changed(deviceId);
  }

  /** Newest first, the oldest events leave once the snapshot is over its limits. */
  private async followLogs(
    deviceId: string,
    targetId: string,
    logs: StatusLogs,
  ): Promise<void> {
    const current = await this.prisma.deviceLogs.findUnique({
      where: { deviceId },
    });
    if (current?.targetId !== targetId) return; // a newer request replaced it
    const entries = [...logs.entries, ...(current.entries as LogEntry[])];
    let size = 1 + entries.reduce((sum, e) => sum + entryBytes(e), 0);
    let truncated = current.truncated || logs.truncated;
    while (entries.length > MAX_LOG_ENTRIES || size > MAX_LOG_BYTES) {
      size -= entryBytes(entries.pop()!);
      truncated = true;
    }
    const { count } = await this.prisma.deviceLogs.updateMany({
      where: { deviceId, targetId },
      data: {
        entries,
        truncated,
        omitted: current.omitted + logs.omitted,
        receivedAt: new Date(),
      },
    });
    if (count > 0) this.changed(deviceId);
  }

  /**
   * Presence from the broker's client list taken at `listedAt`: a device whose presence changed after it (a live hello
   * or will processed meanwhile) keeps the newer one.
   */
  private async reconcile(
    clients: BrokerClient[],
    listedAt: Date,
  ): Promise<void> {
    const online = clients
      .filter(
        (c) =>
          c.connections.length > 0 &&
          c.roles.some(
            (r) => r.rolename === DEVICE_ROLE || r.rolename === PENDING_ROLE,
          ),
      )
      .map((c) => c.username);
    const presenceChangedAt = new Date();
    const before = { lt: listedAt };
    const changed = await this.prisma.$transaction([
      this.prisma.device.updateMany({
        where: {
          id: { in: online },
          presence: { not: 'online' },
          presenceChangedAt: before,
        },
        data: {
          presence: 'online',
          presenceChangedAt,
          lastSeenAt: presenceChangedAt,
        },
      }),
      this.prisma.device.updateMany({
        where: {
          id: { notIn: online },
          presence: { not: 'offline' },
          presenceChangedAt: before,
        },
        data: { presence: 'offline', presenceChangedAt },
      }),
    ]);
    if (changed.some(({ count }) => count > 0)) {
      this.changed();
    }
  }

  // Without the broker nobody can tell whether a device is still connected.
  private async markUnknown(): Promise<void> {
    const { count } = await this.prisma.device.updateMany({
      where: { presence: { not: 'unknown' } },
      data: { presence: 'unknown', presenceChangedAt: new Date() },
    });
    if (count > 0) this.changed();
  }
}

function assistSummary(
  { desiredConfig, remoteSessions: [session] }: DeviceWithSession,
  operators: NamedRef[],
): AssistSummary {
  return {
    mode:
      ((desiredConfig as ConfigValues | null)?.[
        'assist.mode'
      ] as AssistSummary['mode']) ?? 'disabled',
    session: session
      ? {
          operator: operators.find((o) => o.id === session.operatorId) ?? null,
          viewOnly: session.viewOnly,
          state: session.endReason
            ? 'closing'
            : session.target.state === 'succeeded'
              ? 'active'
              : 'opening',
          createdAt: session.createdAt.toISOString(),
        }
      : null,
  };
}

const summary = (
  device: DeviceWithSession,
  tree: Tree,
  operators: NamedRef[],
): DeviceSummary => ({
  id: device.id,
  name: device.name,
  enrollment: device.enrollment,
  presence: device.presence,
  presenceChangedAt: device.presenceChangedAt.toISOString(),
  lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
  hostname: device.hostname,
  osName: device.osName,
  addresses: device.addresses,
  capabilities: device.capabilities,
  agentVersion: device.agentVersion,
  createdAt: device.createdAt.toISOString(),
  groupId: device.groupId,
  profile: profileRef(resolveDevice(tree, device)?.profile),
  desiredRevision: device.desiredRevision,
  receivedRevision: device.receivedRevision,
  appliedRevision: device.appliedRevision,
  configError: device.configError,
  pendingReboot: device.pendingReboot,
  pendingLogout: device.pendingLogout,
  rdp: device.rdp as DeviceSummary['rdp'],
  inventory: device.inventory as DeviceSummary['inventory'],
  assist: assistSummary(device, operators),
  hardware: device.hardware as Hardware | null,
  replacesId: device.replacesId,
  agentUpdate: device.targets[0]
    ? {
        state: device.targets[0].state,
        version: device.targets[0].activity.packageVersion!,
        error: device.targets[0].error,
      }
    : null,
  replacement: null,
});

/**
 * Same machine for a reassociation proposal: one firmware identifier (SMBIOS UUID, vendor and serial) is equal
 * and none differs. Hostname, IP and MAC addresses never count: they change or repeat too easily.
 */
export function sameHardware(a: Hardware | null, b: Hardware | null): boolean {
  if (!a || !b) return false;
  const serial = (h: Hardware) => h.serial && `${h.vendor}\n${h.serial}`;
  const checks = [
    [a.uuid, b.uuid],
    [serial(a), serial(b)],
  ].filter(([x, y]) => x && y);
  return checks.length > 0 && checks.every(([x, y]) => x === y);
}

/**
 * A request moves into a device's row only when the match is unique both ways: exactly one managed device has
 * its hardware, that device is offline and not being prepared, and no other request matches it. Anything else (clones, a device still
 * online or unknown, several candidates, no usable hardware) stays a separate request for the admin to resolve.
 */
export function withReplacements(devices: DeviceSummary[]): DeviceSummary[] {
  const managed = devices.filter((d) => MANAGED.includes(d.enrollment));
  const requests = new Map<DeviceSummary, DeviceSummary[]>();
  for (const request of devices) {
    if (request.enrollment !== 'pending') continue;
    const same = managed.filter((d) =>
      sameHardware(d.hardware, request.hardware),
    );
    if (
      same.length === 1 &&
      same[0]!.presence === 'offline' &&
      EDITABLE.includes(same[0]!.enrollment)
    ) {
      requests.set(same[0]!, [...(requests.get(same[0]!) ?? []), request]);
    }
  }
  const moved = new Set<string>();
  for (const [device, [request, ...others]] of requests) {
    if (others.length > 0) continue;
    device.replacement = request!;
    moved.add(request!.id);
  }
  return devices.filter((d) => !moved.has(d.id));
}

const profileRef = (profile?: { id: string; name: string }) =>
  profile ? { id: profile.id, name: profile.name } : null;
