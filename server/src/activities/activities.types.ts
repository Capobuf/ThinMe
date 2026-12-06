import { NamedRef } from '../config/config.types.js';

export type ActivityType =
  | 'adopt'
  | 'config_apply'
  | 'reboot'
  | 'shutdown'
  | 'agent_restart'
  | 'assist_open'
  | 'assist_close'
  | 'inventory_refresh'
  | 'logs_read'
  | 'logs_follow';
export type TargetState =
  | 'queued'
  | 'dispatched'
  | 'accepted'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'expired'
  | 'unconfirmed';

// Response shapes, shared with the web app; `!` because the web build checks property initialization.
export class TargetSummary {
  /** Also the commandId the agent answers with. */
  id!: string;
  device!: NamedRef;
  /** Desired configuration revision the command carries; null for a power command. */
  revision!: number | null;
  state!: TargetState;
  /** Last phase the agent reported, e.g. cleanup. */
  phase!: string | null;
  error!: string | null;
  acceptedAt!: string | null;
  finishedAt!: string | null;
  updatedAt!: string;
}

export class ActivitySummary {
  id!: string;
  type!: ActivityType;
  /** Who asked for it; null = the server itself (configuration pushes after a reconnect). */
  actor!: NamedRef | null;
  createdAt!: string;
  targets!: TargetSummary[];
}

/** An asynchronous request was saved and sent: its outcome arrives with the activity. */
export class ActivityRef {
  activityId!: string;
}

/** Commands the console sends to a selection: Sincronizza is a configuration apply. */
export type BulkType = Extract<
  ActivityType,
  'config_apply' | 'inventory_refresh' | 'agent_restart' | 'reboot' | 'shutdown'
>;

/** One activity for the devices that could run the command; the others, left out, with the reason. */
export class BulkActivityRef extends ActivityRef {
  skipped!: { deviceId: string; reason: string }[];
}
