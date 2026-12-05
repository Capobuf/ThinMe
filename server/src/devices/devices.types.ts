export type Presence = 'unknown' | 'online' | 'offline';

// Response shapes, shared with the web app; `!` because the web build checks property initialization.
export class DeviceSummary {
  id!: string;
  name!: string;
  presence!: Presence;
  presenceChangedAt!: string;
  agentVersion!: string | null;
}
