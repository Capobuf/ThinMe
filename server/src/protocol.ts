import { createRequire } from 'node:module';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { ConfigValues } from './config/config-schema.js';
import type {
  Hardware,
  Inventory,
  RdpStatus,
  StatusLogs,
} from './devices/devices.types.js';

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
        // Absent from agents before slice 04.
        adopted?: boolean;
        appliedRevision?: number;
        pendingReboot?: boolean;
        // Absent from agents before slice 06.
        pendingLogout?: boolean;
        // Absent from agents before 0.9.
        hardware?: Hardware;
      }
    >
  | Envelope<'status.offline', { sessionId: string }>
  | Envelope<'status.rdp', RdpStatus>
  | Envelope<'status.inventory', Inventory>
  | Envelope<'status.logs', StatusLogs>;

/** Password hashes of the local accounts, crypt(3) SHA-512. */
export type Credentials = {
  adminPasswordHash: string;
  userPasswordHash?: string;
};

type Command<Type extends string, Payload> = Envelope<Type, Payload> & {
  commandId: string;
  expiresAt: string;
};

export type CommandMessage =
  | (Command<
      'device.adopt' | 'config.apply',
      { config: ConfigValues; credentials?: Credentials }
    > & { revision: number })
  // Power commands, assistance, inventory and logs carry no configuration revision.
  | (Command<
      | 'device.reboot'
      | 'device.shutdown'
      | 'agent.restart'
      | 'assist.close'
      | 'inventory.refresh'
      | 'logs.read'
      | 'logs.follow',
      Record<string, never>
    > & { revision?: never })
  | (Command<
      'assist.open',
      { viewOnly: boolean; username: string; password: string }
    > & { revision?: never })
  | (Command<'agent.update', { version: string; sha256: string }> & {
      revision?: never;
    })
  // Control messages (capability command_query): commandId is the acknowledged command, or the query's own id.
  | (Command<'result.ack', Record<string, never>> & { revision?: never })
  | (Command<'command.query', { commandIds: string[] }> & {
      revision?: never;
    });

export type ResultState =
  'accepted' | 'running' | 'succeeded' | 'failed' | 'expired';

type ResultFields<State> = {
  state: State;
  phase?: string;
  pendingReboot?: boolean;
  pendingLogout?: boolean;
  error?: { code: string; message: string };
};
export type ResultPayload = ResultFields<ResultState>;
/** What an agent knows of a queried command: `unknown` never means it did not run. */
export type KnownCommand = ResultFields<ResultState | 'unknown' | 'queued'> & {
  commandId: string;
};

export type ResultMessage =
  | (Envelope<'command.result', ResultPayload> & { commandId: string })
  | (Envelope<
      'command.status',
      { bootId: string; commands: KnownCommand[] }
    > & {
      commandId: string;
    });

const ajv = new Ajv2020({ allErrors: true });
addFormats.default(ajv);

const require = createRequire(import.meta.url);
const schema = (name: string) =>
  require(`@thinme/protocol/v1/${name}.schema.json`) as object;

export const validateStatusMessage = ajv.compile<StatusMessage>(
  schema('status'),
);
export const validateResultMessage = ajv.compile<ResultMessage>(
  schema('result'),
);
/** The server builds commands itself: this checks them in the tests. */
export const validateCommandMessage = ajv.compile<CommandMessage>(
  schema('command'),
);

/** Lane of each command type (protocol/v1/lanes.json): which commands may run together on one device. */
export const LANES = (
  require('@thinme/protocol/v1/lanes.json') as {
    lanes: Record<string, 'diagnostic' | 'modification' | 'exclusive'>;
  }
).lanes;
