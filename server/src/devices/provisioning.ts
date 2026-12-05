import type { MqttClient } from 'mqtt';
import { dynsec } from '../dynsec.js';

export const DEVICE_ROLE = 'thinme-device';
/** A pending enrollment may only report its own status: presence works, nothing else does. */
export const PENDING_ROLE = 'thinme-pending';

const publish = (topic: string) => ({
  acltype: 'publishClientSend',
  topic: `thinme/v1/devices/%u/${topic}`,
  allow: true,
});

// %u is the device's broker username, i.e. its id: a device can only use its own topics.
const ROLE_ACLS = {
  [DEVICE_ROLE]: [
    ...['status', 'events', 'result', 'logs'].map(publish),
    {
      acltype: 'subscribePattern',
      topic: 'thinme/v1/devices/%u/command',
      allow: true,
    },
  ],
  [PENDING_ROLE]: [publish('status')],
};

/** Creates the device roles the broker does not have yet. The client must be subscribed to dynsec responses. */
export async function ensureRoles(client: MqttClient): Promise<void> {
  const { roles } = await dynsec<{ roles: string[] }>(client, {
    command: 'listRoles',
  });
  for (const [rolename, acls] of Object.entries(ROLE_ACLS)) {
    if (!roles.includes(rolename)) {
      await dynsec(client, { command: 'createRole', rolename, acls });
    }
  }
}
