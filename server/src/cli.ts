// Host-side administration: run inside the server container, prints secrets once on stdout.
import { randomBytes } from 'node:crypto';
import { createAuth } from './auth/auth.js';
import { PrismaService } from './prisma.service.js';
import { createSetupToken } from './settings/settings.service.js';

const USAGE = `Uso:
  setup-token     stampa il token monouso (valido un'ora) per il setup iniziale dalla console
  admin <email>   recupero: nuova password casuale, ruolo amministratore, account riattivato, sessioni chiuse`;

const [command, argument] = process.argv.slice(2);
const prisma = new PrismaService();
try {
  if (command === 'setup-token' && !argument) {
    const token = await createSetupToken(prisma);
    if (token) {
      console.log(
        `Token di setup (valido un'ora, mostrato una sola volta): ${token}`,
      );
    } else {
      console.error(
        'Setup già completato. Per riprendere un account amministratore usa il comando admin.',
      );
      process.exitCode = 1;
    }
  } else if (command === 'admin' && argument?.trim()) {
    const context = await createAuth(prisma).$context;
    const user = await context.internalAdapter.findUserByEmail(
      argument.trim().toLowerCase(),
      { includeAccounts: true },
    );
    if (!user?.accounts.some((a) => a.providerId === 'credential')) {
      console.error(
        'Nessun account con questa email. Il primo amministratore si crea con il setup (comando setup-token).',
      );
      process.exitCode = 1;
    } else {
      const password = randomBytes(18).toString('base64url');
      const id = user.user.id;
      await context.internalAdapter.updatePassword(
        id,
        await context.password.hash(password),
      );
      await context.internalAdapter.updateUser(id, {
        role: 'admin',
        banned: false,
        banReason: null,
        banExpires: null,
      });
      await context.internalAdapter.deleteUserSessions(id);
      await prisma.auditEvent.create({
        data: { action: 'user.recover', targetId: id },
      });
      console.log(
        `Password di ${user.user.email} (mostrata una sola volta): ${password}`,
      );
    }
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} finally {
  await prisma.$disconnect();
}
