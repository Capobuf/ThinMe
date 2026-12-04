export type Presence = 'unknown' | 'online' | 'offline';

export interface DeviceSummary {
  id: string;
  name: string;
  presence: Presence;
  presenceChangedAt: string;
  agentVersion: string | null;
}
