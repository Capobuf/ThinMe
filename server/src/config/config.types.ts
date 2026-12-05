import type { Presence } from '../devices/devices.types.js';
import type { ConfigValue, ConfigValues } from './config-schema.js';
import type { PolicyMode, Sourced } from './resolver.js';

// Response shapes, shared with the web app; `!` because the web build checks property initialization.
export class AssetRef {
  /** Hex SHA-256 of the image: the value of an image field (config-schema.ts). */
  sha256!: string;
}

export class NamedRef {
  id!: string;
  name!: string;
}

export class GroupSummary {
  id!: string;
  /** Null only for the company root. */
  parentId!: string | null;
  name!: string;
  policyMode!: PolicyMode;
  profileId!: string | null;
  overrides!: ConfigValues;
  /** The profile devices of this group get; null = no profile. */
  profile!: NamedRef | null;
}

export class ProfileSummary {
  id!: string;
  name!: string;
  description!: string;
  config!: ConfigValues;
  /** The passwords themselves never leave the server. */
  adminPasswordSet!: boolean;
  userPasswordSet!: boolean;
  /** Groups that assign it. */
  groupCount!: number;
  /** Devices (registered or adopted) whose effective profile it is. */
  deviceCount!: number;
  updatedAt!: string;
}

/** What the shared editor needs for a group or a device. */
export class Configuration {
  /** Send it back with the save: a change made meanwhile is a conflict (409). */
  revision!: number;
  profile!: NamedRef | null;
  /** The group that assigns the profile. */
  assignedBy!: NamedRef | null;
  /** This node's own customised fields; not applied while there is no profile. */
  overrides!: ConfigValues;
  /** Value and origin of every field without this node's overrides; null = no profile. */
  inherited!: Record<string, Sourced> | null;
}

export class FieldChange {
  key!: string;
  /** Null = the device had (or will have) no profile. */
  from!: ConfigValue | null;
  to!: ConfigValue | null;
}

export class DeviceImpact {
  id!: string;
  name!: string;
  presence!: Presence;
  changes!: FieldChange[];
  /** Its local account passwords would be set again. */
  passwords!: boolean;
}

/** What a change would do, computed by the same code that saves it. */
export class Preview {
  revision!: number;
  /** Devices whose effective configuration or passwords change. */
  devices!: DeviceImpact[];
}
