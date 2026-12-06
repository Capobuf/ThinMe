import type { NamedRef } from '../config/config.types.js';
import type { TargetState } from '../activities/activities.types.js';

export type Presence = 'unknown' | 'online' | 'offline';

/** The operativo's RDP session as the agent observes it (status.schema.json, status.rdp). */
export type RdpStatus = {
  state:
    | 'not_configured'
    | 'stopped'
    | 'connecting'
    | 'connected'
    | 'disconnected'
    | 'paused'
    | 'unknown';
  since: string;
  restarts: number;
  pendingRestart: boolean;
  lastError?: { code: string; at: string };
};

/** One exported journal event (status.schema.json, logEntry): already redacted by the agent. */
export type LogEntry = {
  time: string;
  source: 'thinme-agent' | 'systemd';
  /** Syslog priority, 0 emergency … 7 debug, when journald recorded one. */
  priority?: number;
  message: string;
};

/** status.logs payload: the answer to the logs.read with this commandId. */
export type StatusLogs = {
  commandId: string;
  entries: LogEntry[];
  truncated: boolean;
  omitted: number;
  /** New events of a logs.follow, added to its snapshot. */
  follow?: boolean;
};

/** Scheda Log: the latest snapshot and the latest request, whose state says whether the snapshot is current. */
export class DeviceLogsSummary {
  /** null = never received. entries newest first. */
  snapshot!: {
    requestedAt: string;
    receivedAt: string;
    truncated: boolean;
    omitted: number;
    entries: LogEntry[];
  } | null;
  /** null = never requested. */
  request!: {
    activityId: string;
    state: TargetState;
    error: string | null;
    createdAt: string;
    /** A logs.follow: until when the agent sends new events (null once it failed). */
    followUntil: string | null;
    follow: boolean;
  } | null;
}

/** Hardware and network snapshot (status.schema.json, status.inventory): null = not detected. */
export type Inventory = {
  vendor: string | null;
  model: string | null;
  serial: string | null;
  cpuModel: string | null;
  cpuCores: number | null;
  cpuThreads: number | null;
  memoryBytes: number | null;
  kernel: string | null;
  bootedAt: string | null;
  rootFilesystem: { sizeBytes: number; availableBytes: number } | null;
  disks:
    | {
        name: string;
        model: string | null;
        sizeBytes: number;
        rotational: boolean | null;
        transport: string | null;
      }[]
    | null;
  interfaces:
    | {
        name: string;
        mac: string | null;
        state: string | null;
        addresses: string[];
      }[]
    | null;
  gateway: string | null;
  dns: string[] | null;
  /** Managed packages, version null = not installed; absent from agents before 0.7. */
  software?: { name: string; version: string | null }[] | null;
};

export type Enrollment =
  | 'pending'
  | 'registered'
  | 'adopting'
  | 'adopted'
  | 'failed'
  | 'rejected'
  | 'revoked'
  | 'removed';

/**
 * Lifecycle rules shared by the API and the console (#101). EDITABLE: managed devices the admin can rename, move and
 * customise, or replace with a reinstallation; not while the one-time preparation runs (adopting).
 */
export const EDITABLE: Enrollment[] = ['registered', 'adopted', 'failed'];
/** Rimuovi: an editable device, online or not, or a revoked one still listed. */
export const REMOVABLE: Enrollment[] = [...EDITABLE, 'revoked'];

/**
 * Firmware identity reported by the agent (enrollment, hello): stable across reinstallations of Ubuntu, unlike
 * the installation's UUID. null = missing or a known placeholder. It only proposes a match, never authenticates.
 */
export type Hardware = {
  /** SMBIOS system UUID, lower case. */
  uuid: string | null;
  vendor: string | null;
  serial: string | null;
};

/**
 * Orders two agent versions (agent/VERSION: numbers separated by dots): negative when `a` is older. null when either
 * is not such a version. The agent checks again with dpkg before installing.
 */
export function compareVersions(a: string | null, b: string): number | null {
  const parse = (v: string | null) =>
    v && /^\d+(\.\d+)*$/.test(v) ? v.split('.').map(Number) : null;
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const order = (x[i] ?? 0) - (y[i] ?? 0);
    if (order !== 0) return Math.sign(order);
  }
  return 0;
}

// Response shapes, shared with the web app; `!` because the web build checks property initialization.
export class DeviceSummary {
  id!: string;
  name!: string;
  enrollment!: Enrollment;
  presence!: Presence;
  presenceChangedAt!: string;
  /** Last time the device was known connected; null if never. */
  lastSeenAt!: string | null;
  hostname!: string | null;
  osName!: string | null;
  /** Last reported IP addresses. */
  addresses!: string[];
  capabilities!: string[];
  agentVersion!: string | null;
  /** When the enrollment was requested. */
  createdAt!: string;
  groupId!: string;
  /** Effective profile from the device's place in the tree; null = no profile. */
  profile!: { id: string; name: string } | null;
  /** Revision of the configuration the server wants on the device; 0 = none yet. Not what is applied. */
  desiredRevision!: number;
  /** Highest revision the agent accepted; not applied yet. */
  receivedRevision!: number;
  /** Revision the agent applied and verified. */
  appliedRevision!: number;
  /** Why the last configuration could not be applied; null after a successful apply. */
  configError!: string | null;
  /** An applied setting takes effect after a reboot. */
  pendingReboot!: boolean;
  /** The operativo's running session gets an applied setting only at its next login. */
  pendingLogout!: boolean;
  /** Last RDP session state reported by the agent, with the server time it arrived; null = none yet. */
  rdp!: (RdpStatus & { receivedAt: string }) | null;
  /** Latest inventory snapshot, with the server time it arrived; null = none yet (agents before 0.6). */
  inventory!: (Inventory & { receivedAt: string }) | null;
  assist!: AssistSummary;
  /** null = none reported (agents before 0.9 until the backfill from their inventory). */
  hardware!: Hardware | null;
  /** The installation this one replaced (Riassocia): removed, with its history. */
  replacesId!: string | null;
  /** The latest Aggiorna agent of this device (#50): its outcome and the version it installs; null = none. */
  agentUpdate!: {
    state: TargetState;
    version: string;
    error: string | null;
  } | null;
  /**
   * List only: a new installation waiting for approval, recognised as this offline device by its hardware. It is
   * shown in this device's row instead of a row of its own; null elsewhere.
   */
  replacement!: DeviceSummary | null;
}

/** Remote assistance (SPEC 07.5) on one device. */
export class AssistSummary {
  /** The policy in the device's desired configuration (assist.mode). */
  mode!: 'disabled' | 'control' | 'view';
  /**
   * The session not ended yet; null = none. opening: the command is in progress; active: the viewer may connect;
   * closing: its access ended, the device has not confirmed the end of the sharing yet.
   */
  session!: {
    operator: NamedRef | null;
    viewOnly: boolean;
    state: 'opening' | 'active' | 'closing';
    createdAt: string;
  } | null;
}

export class EnrollmentCommand {
  /** Shell command for Ubuntu: contains the enrollment token, shown only in this response. */
  command!: string;
  expiresAt!: string;
  /** Where the command installs from: http:// means nothing is encrypted. */
  managerUrl!: string;
}

export class EnrollmentCredentials {
  /** The device's broker password, returned once. */
  password!: string;
}
