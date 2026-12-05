import type { MqttClient } from 'mqtt';
import { dynsec } from '../dynsec.js';

export const DEVICE_ROLE = 'thinme-device';
/** A pending enrollment may only report its own status: presence works, nothing else does. */
export const PENDING_ROLE = 'thinme-pending';
/** The server's own account: the plugin's admin role cannot publish on device topics. */
const MANAGER_ROLE = 'thinme-manager';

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
  [MANAGER_ROLE]: [
    {
      acltype: 'publishClientSend',
      topic: 'thinme/v1/devices/+/command',
      allow: true,
    },
  ],
};

/**
 * Creates the roles the broker does not have yet and gives the server's account the manager role.
 * Returns true when it just gave the role: the broker then closes the account's connections to apply it.
 * The client must be subscribed to dynsec responses.
 */
export async function ensureRoles(client: MqttClient): Promise<boolean> {
  const { roles } = await dynsec<{ roles: string[] }>(client, {
    command: 'listRoles',
  });
  for (const [rolename, acls] of Object.entries(ROLE_ACLS)) {
    if (!roles.includes(rolename)) {
      await dynsec(client, { command: 'createRole', rolename, acls });
    }
  }
  const username = client.options.username!;
  const { client: self } = await dynsec<{
    client: { roles: { rolename: string }[] };
  }>(client, { command: 'getClient', username });
  if (self.roles.some((role) => role.rolename === MANAGER_ROLE)) return false;
  await dynsec(client, {
    command: 'addClientRole',
    username,
    rolename: MANAGER_ROLE,
  });
  return true;
}
