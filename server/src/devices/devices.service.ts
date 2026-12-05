import {
  Injectable,
  Logger,
  MessageEvent,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Subject } from 'rxjs';
import { loadTree, resolveDevice, type Tree } from '../config/tree.js';
import { DYNSEC_RESPONSE_TOPIC, dynsec } from '../dynsec.js';
import { MqttService } from '../mqtt.service.js';
import { PrismaService } from '../prisma.service.js';
import { validateStatusMessage } from '../protocol.js';
import type { Device } from '../generated/prisma/client.js';
import type { DeviceSummary } from './devices.types.js';
import { DEVICE_ROLE, ensureRoles, PENDING_ROLE } from './provisioning.js';

const STATUS_TOPIC = /^thinme\/v1\/devices\/([0-9a-f-]{36})\/status$/;
const MAX_STATUS_BYTES = 16 * 1024;
const RESYNC_DELAY_MS = 5_000;

interface BrokerClient {
  username: string;
  roles: { rolename: string }[];
  connections: unknown[];
}

/**
 * Presence comes from live hello and will (LWT) messages; after every connection to the broker it is
 * reconciled with the broker's list of connected clients. Retained status only refreshes details.
 */
@Injectable()
export class DevicesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DevicesService.name);
  readonly events = new Subject<MessageEvent>();
  // MQTT events are applied one at a time, in arrival order.
  private queue = Promise.resolve();
  private resync?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mqtt: MqttService,
  ) {}

  onModuleInit(): void {
    const { client } = this.mqtt;
    client.on('connect', () => this.enqueue('sync', () => this.sync()));
    client.on('close', () => {
      if (!client.disconnecting) {
        this.enqueue('mark unknown', () => this.markUnknown());
      }
    });
    client.on('message', (topic, payload, packet) => {
      const deviceId = STATUS_TOPIC.exec(topic)?.[1];
      if (deviceId) {
        this.enqueue('status', () =>
          this.applyStatus(deviceId, payload, packet.retain),
        );
      }
    });
  }

  onModuleDestroy(): Promise<void> {
    clearTimeout(this.resync);
    return this.queue;
  }

  /** Pending requests and devices; rejected requests are kept only for the record. */
  async list(): Promise<DeviceSummary[]> {
    const devices = await this.prisma.device.findMany({
      where: { enrollment: { not: 'rejected' } },
      orderBy: { name: 'asc' },
    });
    const tree = await loadTree(this.prisma);
    return devices.map((device) => summary(device, tree));
  }

  async get(id: string): Promise<DeviceSummary> {
    const device = await this.prisma.device.findUnique({ where: { id } });
    if (!device) throw new NotFoundException('Dispositivo non trovato.');
    return summary(device, await loadTree(this.prisma));
  }

  changed(id?: string): void {
    this.events.next({ type: 'device.changed', data: id ? { id } : {} });
  }

  private enqueue(name: string, task: () => Promise<void>): void {
    this.queue = this.queue.then(task).catch((error: unknown) => {
      this.logger.error(`Presence ${name} failed: ${String(error)}`);
      // A lost write would stay wrong until the device reconnects: resync from the broker instead.
      if (!this.resync && this.mqtt.connected) {
        this.resync = setTimeout(() => {
          this.resync = undefined;
          this.enqueue('sync', () => this.sync());
        }, RESYNC_DELAY_MS);
      }
    });
  }

  private async sync(): Promise<void> {
    await this.mqtt.client.subscribeAsync(
      ['thinme/v1/devices/+/status', DYNSEC_RESPONSE_TOPIC],
      { qos: 1 },
    );
    await ensureRoles(this.mqtt.client);
    await this.reconcile();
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
    const { count } = await this.prisma.device.updateMany({
      // Rejected and revoked devices have no broker identity: a late message must not bring them back.
      where: { id: deviceId, enrollment: { in: ['pending', 'registered'] } },
      data:
        message.type === 'status.hello'
          ? {
              ...presence,
              agentVersion: message.payload.agentVersion,
              bootId: message.payload.bootId,
              sessionId: message.payload.sessionId,
              hostname: message.payload.hostname,
              osName: message.payload.osName,
              addresses: message.payload.addresses,
              capabilities: message.payload.capabilities,
            }
          : presence,
    });
    if (count === 0) {
      this.logger.warn(`Status from unknown or revoked device ${deviceId}`);
      return;
    }
    this.changed(deviceId);
  }

  private async reconcile(): Promise<void> {
    const { clients } = await dynsec<{ clients: BrokerClient[] }>(
      this.mqtt.client,
      { command: 'listClients', verbose: true },
    );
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
    const changed = await this.prisma.$transaction([
      this.prisma.device.updateMany({
        where: { id: { in: online }, presence: { not: 'online' } },
        data: {
          presence: 'online',
          presenceChangedAt,
          lastSeenAt: presenceChangedAt,
        },
      }),
      this.prisma.device.updateMany({
        where: { id: { notIn: online }, presence: { not: 'offline' } },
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

const summary = (device: Device, tree: Tree): DeviceSummary => ({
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
});

const profileRef = (profile?: { id: string; name: string }) =>
  profile ? { id: profile.id, name: profile.name } : null;
