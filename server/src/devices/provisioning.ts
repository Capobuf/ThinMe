import { randomBytes, randomUUID } from 'node:crypto';
import type { MqttClient } from 'mqtt';
import { dynsec } from '../dynsec.js';
import type { PrismaService } from '../prisma.service.js';

export const DEVICE_ROLE = 'thinme-device';

// %u is the device's broker username, i.e. its id: a device can only use its own topics.
const DEVICE_ACLS = [
  ...['status', 'events', 'result', 'logs'].map((topic) => ({
    acltype: 'publishClientSend',
    topic: `thinme/v1/devices/%u/${topic}`,
    allow: true,
  })),
  {
    acltype: 'subscribePattern',
    topic: 'thinme/v1/devices/%u/command',
    allow: true,
  },
];

export interface DeviceCredentials {
  deviceId: string;
  password: string;
}

/** Registers a device and its broker identity; the password is returned once and stored only as a broker hash. */
export async function createDevice(
  prisma: PrismaService,
  client: MqttClient,
  name: string,
): Promise<DeviceCredentials> {
  const { roles } = await dynsec<{ roles: string[] }>(client, {
    command: 'listRoles',
  });
  if (!roles.includes(DEVICE_ROLE)) {
    await dynsec(client, {
      command: 'createRole',
      rolename: DEVICE_ROLE,
      acls: DEVICE_ACLS,
    });
  }
  const deviceId = randomUUID();
  const password = randomBytes(24).toString('base64url');
  await dynsec(client, {
    command: 'createClient',
    username: deviceId,
    clientid: deviceId, // otherwise a device could take over another's session
    password,
    roles: [{ rolename: DEVICE_ROLE }],
  });
  try {
    // A broker identity created just now has no connection yet.
    await prisma.device.create({
      data: { id: deviceId, name, presence: 'offline' },
    });
  } catch (error) {
    await dynsec(client, { command: 'deleteClient', username: deviceId });
    throw error;
  }
  return { deviceId, password };
}
