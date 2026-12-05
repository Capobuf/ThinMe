import { createRequire } from 'node:module';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

type Envelope<Type extends string, Payload> = {
  schemaVersion: 1;
  messageId: string;
  type: Type;
  timestamp: string;
  payload: Payload;
};

export type StatusMessage =
  | Envelope<
      'status.hello',
      {
        agentVersion: string;
        bootId: string;
        sessionId: string;
        hostname: string;
        osName: string;
        addresses: string[];
        capabilities: string[];
      }
    >
  | Envelope<'status.offline', { sessionId: string }>;

const ajv = new Ajv2020({ allErrors: true });
addFormats.default(ajv);

const require = createRequire(import.meta.url);

export const validateStatusMessage = ajv.compile<StatusMessage>(
  require('@thinme/protocol/v1/status.schema.json') as object,
);
