import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import {
  validateCommandMessage,
  validateResultMessage,
  validateStatusMessage,
} from './protocol.js';

const fixtures = join(
  dirname(
    createRequire(import.meta.url).resolve(
      '@thinme/protocol/v1/status.schema.json',
    ),
  ),
  'fixtures',
);

describe.each([
  ['status', validateStatusMessage],
  ['command', validateCommandMessage],
  ['result', validateResultMessage],
])('%s schema', (topic, validate) => {
  it.each(['valid', 'invalid'])('matches the %s fixtures', (kind) => {
    const files = readdirSync(join(fixtures, topic, kind));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const message: unknown = JSON.parse(
        readFileSync(join(fixtures, topic, kind, file), 'utf8'),
      );
      expect(validate(message), file).toBe(kind === 'valid');
    }
  });
});
