import {
  CircleCheck,
  CircleHelp,
  CircleMinus,
  type LucideIcon,
} from 'lucide-react';
import type {
  ActivityType,
  TargetState,
} from '../../../server/src/activities/activities.types';
import type {
  DeviceSummary,
  Enrollment,
  Presence,
} from '../../../server/src/devices/devices.types';

/** Presence labels (UI.md §6.2): only Online is coloured; Offline is neutral, never an error. */
export const PRESENCE: Record<
  Presence,
  { label: string; icon: LucideIcon; className: string }
> = {
  online: { label: 'Online', icon: CircleCheck, className: 'text-success' },
  offline: {
    label: 'Offline',
    icon: CircleMinus,
    className: 'text-muted-foreground',
  },
  unknown: {
    label: 'Sconosciuto',
    icon: CircleHelp,
    className: 'text-muted-foreground',
  },
};

/** Lifecycle labels (UI.md §6.2): approved but not converted is still waiting for adoption. */
export const ENROLLMENT: Record<Enrollment, string> = {
  pending: 'In attesa di approvazione',
  registered: 'In attesa di adozione',
  adopting: 'Adozione in corso',
  adopted: 'Adottato',
  failed: 'Adozione non riuscita',
  rejected: 'Rifiutato',
  revoked: 'Revocato',
};

/** Devices that can be adopted: approved and not converted yet, or a failed adoption to retry. */
export const ADOPTABLE: Enrollment[] = ['registered', 'failed'];

/**
 * Configuration state of an adopted device (UI.md §6.2): desired, received and applied revisions are
 * separate facts; "Applicata" only when the agent verified the desired revision.
 */
export function configState(device: DeviceSummary): string {
  if (!device.profile) return 'Senza profilo';
  // Also a failed Sincronizza of the revision already applied: the agent could not verify it.
  if (device.configError) return 'Errore';
  if (device.appliedRevision === device.desiredRevision) {
    return device.pendingReboot ? 'Riavvio richiesto' : 'Applicata';
  }
  return device.presence === 'online' ? 'In corso' : 'In attesa di connessione';
}

export const ACTIVITY_TYPE: Record<ActivityType, string> = {
  adopt: 'Adozione',
  config_apply: 'Applicazione configurazione',
};

export const TARGET_STATE: Record<TargetState, string> = {
  queued: 'In attesa',
  dispatched: 'Inviata',
  accepted: 'Ricevuta',
  running: 'In esecuzione',
  succeeded: 'Completata',
  failed: 'Fallita',
  expired: 'Scaduta',
};

/** Phases the agent reports (protocol/v1/result.schema.json). */
export const PHASE: Record<string, string> = {
  preflight: 'controlli preliminari',
  accounts: 'account',
  cleanup: 'pulizia',
  reboot: 'riavvio',
  apply: 'applicazione',
  verify: 'verifica',
};
