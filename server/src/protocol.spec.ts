import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { validateStatusMessage } from './protocol.js';

const fixtures = join(
  dirname(
    createRequire(import.meta.url).resolve(
      '@thinme/protocol/v1/status.schema.json',
    ),
  ),
  'fixtures/status',
);

describe('status schema', () => {
  it.each(['valid', 'invalid'])('matches the %s fixtures', (kind) => {
    const files = readdirSync(join(fixtures, kind));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const message: unknown = JSON.parse(
        readFileSync(join(fixtures, kind, file), 'utf8'),
      );
      expect(validateStatusMessage(message), file).toBe(kind === 'valid');
    }
  });
});
