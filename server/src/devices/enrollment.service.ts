import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '../config/config.service.js';
import { ROOT_GROUP_ID } from '../config/tree.js';
import { dynsec } from '../dynsec.js';
import { requiredEnv } from '../env.js';
import { MqttService } from '../mqtt.service.js';
import { PrismaService } from '../prisma.service.js';
import type { EnrollDto, UpdateDeviceDto } from './devices.dto.js';
import { DevicesService } from './devices.service.js';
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
  // install.sh and the .deb it checks, built by agent/package.sh.
  private readonly agentDir = requiredEnv('AGENT_DIST_DIR');

  constructor(
    private readonly prisma: PrismaService,
    private readonly mqtt: MqttService,
    private readonly devices: DevicesService,
    private readonly config: ConfigService,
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
    const { token, deviceId: id, ...facts } = dto;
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
        'Questa installazione è già stata approvata, rifiutata o revocata. Per registrarla di nuovo elimina /var/lib/thinme/credentials.json sul dispositivo ed esegui di nuovo il comando.',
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

  /** Approves (device role, no change on the device itself), rejects or revokes. */
  async setEnrollment(
    actorId: string,
    id: string,
    enrollment: UpdateDeviceDto['enrollment'],
  ): Promise<void> {
    // Any device with a broker identity can be revoked, also while it is being adopted.
    const from: Enrollment[] =
      enrollment === 'revoked'
        ? ['registered', 'adopting', 'adopted', 'failed']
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
  }
}
