// Host-side administration: run inside the server container, prints secrets once on stdout.
import { randomBytes } from 'node:crypto';
import mqtt from 'mqtt';
import { normalizeUsername } from './auth/auth.service.js';
import { hashPassword } from './auth/password.js';
import { createDevice } from './devices/provisioning.js';
import { DYNSEC_RESPONSE_TOPIC } from './dynsec.js';
import { requiredEnv } from './env.js';
import { PrismaService } from './prisma.service.js';

const USAGE = `Uso:
  admin <username> [nome visualizzato]   crea l'amministratore o ne reimposta la password
  device <nome>                          registra un dispositivo e stampa le sue credenziali`;

const [command, name, displayName] = process.argv.slice(2);
const prisma = new PrismaService();
try {
  if (command === 'admin' && name?.trim()) {
    const username = normalizeUsername(name);
    const password = randomBytes(18).toString('base64url');
    const passwordHash = await hashPassword(password);
    await prisma.$transaction([
      prisma.user.upsert({
        where: { username },
        create: {
          username,
          displayName: displayName ?? username,
          passwordHash,
        },
        update: { passwordHash },
      }),
      prisma.session.deleteMany({ where: { user: { username } } }),
    ]);
    console.log(
      `Password di ${username} (mostrata una sola volta): ${password}`,
    );
  } else if (command === 'device' && name?.trim()) {
    const client = await mqtt.connectAsync(requiredEnv('MQTT_URL'), {
      protocolVersion: 5,
      username: requiredEnv('MQTT_USERNAME'),
      password: requiredEnv('MQTT_PASSWORD'),
    });
    try {
      await client.subscribeAsync(DYNSEC_RESPONSE_TOPIC, { qos: 1 });
      const credentials = await createDevice(prisma, client, name.trim());
      console.log(JSON.stringify(credentials, null, 2));
    } finally {
      await client.endAsync();
    }
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} finally {
  await prisma.$disconnect();
}
