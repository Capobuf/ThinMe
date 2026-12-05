import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import mqtt from 'mqtt';
import type { TestProject } from 'vitest/node';
import { ensureRoles } from '../src/devices/provisioning.js';
import { DYNSEC_RESPONSE_TOPIC } from '../src/dynsec.js';

export default async function setup(project: TestProject): Promise<void> {
  const agentDir = project.config.env.AGENT_DIST_DIR!;
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(join(agentDir, 'install.sh'), '#!/bin/sh\n');
  execFileSync('npx', ['prisma', 'migrate', 'reset', '--force'], {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: project.config.env.DATABASE_URL },
  });
  // A broker the server has already started on: on a fresh one the first test server would be
  // disconnected while it gives itself the manager role (covered in devices.e2e-spec.ts).
  const client = await mqtt.connectAsync(process.env.MQTT_URL!, {
    protocolVersion: 5,
    username: process.env.MQTT_USERNAME,
    password: process.env.MQTT_PASSWORD,
    reconnectPeriod: 0,
  });
  await client.subscribeAsync(DYNSEC_RESPONSE_TOPIC);
  await ensureRoles(client);
  await client.endAsync(true);
}
