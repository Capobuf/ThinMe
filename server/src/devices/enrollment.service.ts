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
import { MqttService } from '../mqtt.service.js';
import { PrismaService } from '../prisma.service.js';
import type { EnrollDto, UpdateDeviceDto } from './devices.dto.js';
import { DevicesService, MANAGED } from './devices.service.js';
import type {
  Enrollment,
  EnrollmentCommand,
  EnrollmentCredentials,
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
    const { token, deviceId: id, hardware, ...rest } = dto;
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
    const existing = await this.prisma.device.findUnique({ where: { id } });
    if (existing && existing.enrollment !== 'pending') {
      throw new ConflictException(
        'Questa installazione è già stata approvata, rifiutata, revocata o rimossa. Per registrarla di nuovo elimina /var/lib/thinme/credentials.json sul dispositivo ed esegui di nuovo il comando.',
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
    // Any device with a broker identity can be revoked or removed, also while it is being adopted.
    const from: Enrollment[] =
      enrollment === 'revoked'
        ? MANAGED
        : enrollment === 'removed'
          ? [...MANAGED, 'revoked']
          : ['pending'];
    const conflict = new ConflictException(
      'Operazione non consentita nello stato attuale del dispositivo.',
    );
    if (!from.includes((await this.devices.get(id)).enrollment)) throw conflict;
    const { client } = this.mqtt;
    if (enrollment === 'registered') {
      await dynsec(client, {
        command: 'modifyClient',
        username: id,
        roles: [{ rolename: DEVICE_ROLE }],
      });
    } else {
      // Also disconnects the device. An identity already gone (a retry) is the state we want.
      await dynsec(client, { command: 'deleteClient', username: id }).catch(
        (error: unknown) => {
          if (!String(error).includes('not found')) throw error;
        },
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.device.updateMany({
        where: { id, enrollment: { in: from } },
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
      if (count === 0) throw conflict;
      await tx.auditEvent.create({
        data: { actorId, action: `device.${enrollment}`, targetId: id },
      });
    });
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
    const [device, old] = await Promise.all(
      [id, oldId].map((where) =>
        this.prisma.device.findUnique({ where: { id: where } }),
      ),
    );
    if (!device || !old)
      throw new NotFoundException('Dispositivo non trovato.');
    const conflict = new ConflictException(
      'Riassociazione non più possibile: la richiesta o il dispositivo sono cambiati. Aggiorna e riprova.',
    );
    if (device.enrollment !== 'pending' || !MANAGED.includes(old.enrollment)) {
      throw conflict;
    }
    if (old.presence !== 'offline') {
      throw new ConflictException(
        `${old.name} risulta ${old.presence === 'online' ? 'online' : 'in uno stato sconosciuto'}: si sostituisce solo un dispositivo offline. Se sono due computer diversi, adotta la richiesta come nuovo dispositivo.`,
      );
    }
    const { client } = this.mqtt;
    await dynsec(client, { command: 'deleteClient', username: oldId }).catch(
      (error: unknown) => {
        if (!String(error).includes('not found')) throw error;
      },
    );
    await dynsec(client, {
      command: 'modifyClient',
      username: id,
      roles: [{ rolename: DEVICE_ROLE }],
    });
    try {
      await this.prisma.$transaction(async (tx) => {
        const now = new Date();
        const removed = await tx.device.updateMany({
          where: { id: oldId, enrollment: { in: MANAGED } },
          data: {
            enrollment: 'removed',
            presence: 'offline',
            presenceChangedAt: now,
          },
        });
        const approved = await tx.device.updateMany({
          where: { id, enrollment: 'pending' },
          data: {
            enrollment: 'registered',
            name: old.name,
            groupId: old.groupId,
            overrides: old.overrides ?? {},
            replacesId: oldId,
          },
        });
        if (removed.count === 0 || approved.count === 0) throw conflict;
        await tx.auditEvent.createMany({
          data: [
            { actorId, action: 'device.removed', targetId: oldId },
            { actorId, action: 'device.reassociated', targetId: id },
          ],
        });
      });
    } catch (error) {
      // Still a request in the database: it must not keep the device role.
      await dynsec(client, {
        command: 'modifyClient',
        username: id,
        roles: [{ rolename: PENDING_ROLE }],
      }).catch((revert: unknown) =>
        this.logger.error(
          `Pending role not restored for ${id}: ${String(revert)}`,
        ),
      );
      throw error;
    }
    this.devices.changed();
    await this.config.sync();
  }
}
