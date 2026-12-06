import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ActivitiesService } from '../activities/activities.service.js';
import { ConfigService } from '../config/config.service.js';
import { ROOT_GROUP_ID } from '../config/tree.js';
import { dynsec } from '../dynsec.js';
import { requiredEnv } from '../env.js';
import type { MqttClient } from 'mqtt';
import type { Device, Prisma } from '../generated/prisma/client.js';
import { MqttService } from '../mqtt.service.js';
import { PrismaService } from '../prisma.service.js';
import type { EnrollDto, UpdateDeviceDto } from './devices.dto.js';
import { DevicesService, MANAGED } from './devices.service.js';
import {
  EDITABLE,
  type Enrollment,
  type EnrollmentCommand,
  type EnrollmentCredentials,
  REMOVABLE,
} from './devices.types.js';
import { DEVICE_ROLE, PENDING_ROLE } from './provisioning.js';

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const sha256 = (data: string | Buffer) =>
  createHash('sha256').update(data).digest('hex');

/** Enrollment (SPEC 02, 12.4): install command, agent requests, approval, rejection and revocation. */
@Injectable()
export class EnrollmentService {
  private readonly logger = new Logger(EnrollmentService.name);
  // install.sh and the .deb it checks, built by agent/package.sh.
  private readonly agentDir = requiredEnv('AGENT_DIST_DIR');

  constructor(
    private readonly prisma: PrismaService,
    private readonly mqtt: MqttService,
    private readonly devices: DevicesService,
    private readonly config: ConfigService,
    private readonly activities: ActivitiesService,
  ) {}

  /** A new enrollment token, valid for a day, inside the command the admin runs on the device. */
  async createCommand(actorId: string): Promise<EnrollmentCommand> {
    const { managerUrl } = await this.prisma.settings.findUniqueOrThrow({
      where: { id: 1 },
    });
    if (!managerUrl) {
      throw new ConflictException(
        "Imposta l'indirizzo del server in Impostazioni › Generali.",
      );
    }
    const script = await readFile(join(this.agentDir, 'install.sh')).catch(
      () => {
        throw new ServiceUnavailableException(
          "Il pacchetto dell'agent non è disponibile sul server.",
        );
      },
    );
    const token = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);
    await this.prisma.$transaction([
      this.prisma.enrollmentToken.deleteMany({
        where: { expiresAt: { lte: new Date() } },
      }),
      this.prisma.enrollmentToken.create({
        data: { tokenHash: sha256(token), expiresAt },
      }),
      this.prisma.auditEvent.create({
        data: { actorId, action: 'device.enrollment_token' },
      }),
    ]);
    const base = managerUrl.replace(/\/+$/, '');
    // The script's hash comes from the signed-in console, so a download over plain HTTP cannot be swapped;
    // the script checks the package the same way. The token reaches the script on stdin (echo is a shell
    // builtin): never in a URL or in a process's arguments.
    const command =
      `wget -qO thinme-install.sh '${base}/api/agent/install.sh'` +
      ` && echo '${sha256(script)}  thinme-install.sh' | sha256sum -c --quiet` +
      ` && echo '${token}' | sudo sh thinme-install.sh '${base}'`;
    return { command, expiresAt: expiresAt.toISOString(), managerUrl: base };
  }

  /** Records a pending request with a broker identity that may only report its presence. */
  async enroll(dto: EnrollDto): Promise<EnrollmentCredentials> {
    const { token, deviceId: id, hardware, previousId, ...rest } = dto;
    const facts = {
      ...rest,
      ...(hardware && {
        hardware: {
          uuid: hardware.uuid ?? null,
          vendor: hardware.vendor ?? null,
          serial: hardware.serial ?? null,
        },
      }),
    };
    const valid = await this.prisma.enrollmentToken.findFirst({
      where: { tokenHash: sha256(token), expiresAt: { gt: new Date() } },
    });
    if (!valid) {
      throw new UnauthorizedException(
        'Token di registrazione non valido o scaduto: genera un nuovo comando dalla console.',
      );
    }
    if (previousId !== undefined) {
      // Final states only: the identity being replaced can never connect again.
      const previous = await this.prisma.device.findUnique({
        where: { id: previousId },
      });
      if (!previous || previousId === id) {
        throw new ConflictException(
          'Questo PC non risulta registrato su questo server: nuova registrazione annullata, nulla è stato modificato.',
        );
      }
      if (!['rejected', 'revoked', 'removed'].includes(previous.enrollment)) {
        throw new ConflictException(
          `Questo PC è ancora registrato come ${previous.name}: rimuovilo dalla console (o rifiuta la sua richiesta) prima di registrarlo di nuovo. Nulla è stato modificato.`,
        );
      }
    }
    const existing = await this.prisma.device.findUnique({ where: { id } });
    if (existing && existing.enrollment !== 'pending') {
      throw new ConflictException(
        'Questa installazione è già stata approvata, rifiutata, revocata o rimossa. Per registrare di nuovo un PC rimosso dalla console, esegui il comando di installazione aggiungendo --nuova-registrazione.',
      );
    }
    const password = randomBytes(24).toString('base64url');
    const { client } = this.mqtt;
    if (existing) {
      // A retry of the same installation, which may never have saved the earlier password.
      await dynsec(client, {
        command: 'setClientPassword',
        username: id,
        password,
      });
      await this.prisma.device.update({ where: { id }, data: facts });
    } else {
      await dynsec(client, {
        command: 'createClient',
        username: id,
        clientid: id, // otherwise a device could take over another's session
        password,
        roles: [{ rolename: PENDING_ROLE }],
      });
      try {
        // A broker identity created just now has no connection yet.
        await this.prisma.device.create({
          data: {
            id,
            name: facts.hostname,
            enrollment: 'pending',
            presence: 'offline',
            groupId: ROOT_GROUP_ID,
            ...facts,
          },
        });
      } catch (error) {
        await dynsec(client, { command: 'deleteClient', username: id });
        throw error;
      }
    }
    this.devices.changed(id);
    return { password };
  }

  /**
   * Approves (device role, no change on the device itself), rejects, revokes or removes. Removal (Rimuovi) is a
   * revocation that also hides the device from the list; its history stays.
   */
  async setEnrollment(
    actorId: string,
    id: string,
    { enrollment, replaces }: UpdateDeviceDto,
  ): Promise<void> {
    if (replaces !== undefined) {
      if (enrollment !== 'registered') {
        throw new BadRequestException(
          'Solo una richiesta approvata può sostituire un dispositivo.',
        );
      }
      return this.reassociate(actorId, id, replaces);
    }
    // Revoking stays possible while the device is being prepared; removing waits for the preparation's outcome.
    const from: Enrollment[] =
      enrollment === 'revoked'
        ? MANAGED
        : enrollment === 'removed'
          ? REMOVABLE
          : ['pending'];
    const { client } = this.mqtt;
    await this.prisma.$transaction(
      async (tx) => {
        const [device] = await lockDevices(tx, [id]);
        if (!from.includes(device!.enrollment)) {
          throw new ConflictException(
            'Operazione non consentita nello stato attuale del dispositivo.',
          );
        }
        if (enrollment === 'registered') {
          await dynsec(client, {
            command: 'modifyClient',
            username: id,
            roles: [{ rolename: DEVICE_ROLE }],
          });
        } else {
          // Also disconnects the device. An identity already gone (a retry) is the state we want.
          await deleteBrokerClient(client, id);
        }
        await tx.device.update({
          where: { id },
          // Without an identity it cannot connect; its will is refused, so set offline here.
          data:
            enrollment === 'registered'
              ? { enrollment }
              : {
                  enrollment,
                  presence: 'offline',
                  presenceChangedAt: new Date(),
                },
        });
        await tx.auditEvent.create({
          data: { actorId, action: `device.${enrollment}`, targetId: id },
        });
      },
      { timeout: BROKER_TX_MS },
    );
    this.devices.changed(id);
    if (enrollment === 'registered') await this.config.sync();
    // Its viewers lose access now: the device can no longer be told to stop sharing.
    else await this.activities.disconnected(id);
  }

  /**
   * Riassocia (#97): the pending installation `id` takes the place of the offline device `oldId`, by the admin's
   * choice only (the hardware match just proposes it). The new installation keeps its own identity and gets the
   * old one's name, group and overrides; its configuration is computed again and nothing is sent to it (it is
   * still to prepare, #96). The old one is removed with its history and its broker identity is deleted first, so
   * two installations are never authorized together. Broker changes come before the database, which decides:
   * a failure leaves the database as it was and the same request can be repeated.
   */
  private async reassociate(
    actorId: string,
    id: string,
    oldId: string,
  ): Promise<void> {
    const { client } = this.mqtt;
    let promoted = false;
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const devices = await lockDevices(tx, [id, oldId]);
          const device = devices.find((d) => d.id === id)!;
          const old = devices.find((d) => d.id === oldId)!;
          if (
            device.enrollment !== 'pending' ||
            !EDITABLE.includes(old.enrollment)
          ) {
            throw new ConflictException(
              'Riassociazione non più possibile: la richiesta o il dispositivo sono cambiati. Aggiorna e riprova.',
            );
          }
          if (old.presence !== 'offline') {
            throw new ConflictException(
              `${old.name} risulta ${old.presence === 'online' ? 'online' : 'in uno stato sconosciuto'}: si sostituisce solo un dispositivo offline. Se sono due computer diversi, adotta la richiesta come nuovo dispositivo.`,
            );
          }
          await deleteBrokerClient(client, oldId);
          await dynsec(client, {
            command: 'modifyClient',
            username: id,
            roles: [{ rolename: DEVICE_ROLE }],
          });
          promoted = true;
          await tx.device.update({
            where: { id: oldId },
            data: {
              enrollment: 'removed',
              presence: 'offline',
              presenceChangedAt: new Date(),
            },
          });
          await tx.device.update({
            where: { id },
            data: {
              enrollment: 'registered',
              name: old.name,
              groupId: old.groupId,
              overrides: old.overrides ?? {},
              replacesId: oldId,
            },
          });
          await tx.auditEvent.createMany({
            data: [
              { actorId, action: 'device.removed', targetId: oldId },
              { actorId, action: 'device.reassociated', targetId: id },
            ],
          });
        },
        { timeout: BROKER_TX_MS },
      );
    } catch (error) {
      // Still a request in the database: it must not keep the device role.
      if (promoted) {
        await dynsec(client, {
          command: 'modifyClient',
          username: id,
          roles: [{ rolename: PENDING_ROLE }],
        }).catch((revert: unknown) =>
          this.logger.error(
            `Pending role not restored for ${id}: ${String(revert)}`,
          ),
        );
      }
      throw error;
    }
    this.devices.changed();
    await this.config.sync();
  }
}

// A transaction that waits for the broker: up to two Dynamic Security commands of at most 5 s each.
const BROKER_TX_MS = 15_000;

/**
 * Locks the devices' rows until the transaction ends, so the state checked is the state changed: lifecycle changes,
 * adoption, moves and presence updates of these devices wait for it. Locked in id order, against deadlocks.
 */
async function lockDevices(
  tx: Prisma.TransactionClient,
  ids: string[],
): Promise<Device[]> {
  const devices = await tx.$queryRaw<Device[]>`
    SELECT * FROM "Device" WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
  if (devices.length !== ids.length) {
    throw new NotFoundException('Dispositivo non trovato.');
  }
  return devices;
}

/** Deletes a broker identity, which also disconnects it; one already gone (a retry) is the state wanted. */
const deleteBrokerClient = (client: MqttClient, username: string) =>
  dynsec(client, { command: 'deleteClient', username }).catch(
    (error: unknown) => {
      if (!String(error).includes('not found')) throw error;
    },
  );
