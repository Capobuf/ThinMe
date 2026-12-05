import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

export default function setup(project: TestProject): void {
  const agentDir = project.config.env.AGENT_DIST_DIR!;
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(join(agentDir, 'install.sh'), '#!/bin/sh\n');
  execFileSync('npx', ['prisma', 'migrate', 'reset', '--force'], {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: project.config.env.DATABASE_URL },
  });
}
