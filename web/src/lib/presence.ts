import type {
  ActivitySummary,
  ActivityType,
  TargetState,
  TargetSummary,
} from '../../../server/src/activities/activities.types';
import type {
  DeviceSummary,
  Enrollment,
  Presence,
  RdpStatus,
} from '../../../server/src/devices/devices.types';

/** Tone of a state, shown as the colour of its dot (components/status). */
export type Tone =
  'success' | 'warning' | 'destructive' | 'primary' | 'neutral' | 'unknown';

/** Text colour of a tone; only problems are coloured, the rest stays neutral (UI.md §6.2). */
export const TONE_TEXT: Partial<Record<Tone, string>> = {
  warning: 'text-warning',
  destructive: 'text-destructive',
};

/** Dot of a tone (components/status, the activity timeline). */
export const TONE_DOT: Record<Tone, string> = {
  success: 'bg-success ring-success/15',
  warning: 'bg-warning ring-warning/15',
  destructive: 'bg-destructive ring-destructive/15',
  primary: 'bg-primary ring-primary/15',
  neutral: 'bg-muted-foreground/50 ring-transparent',
  unknown: 'border border-muted-foreground/60 ring-transparent',
};

/** Presence labels (UI.md §6.2): only Online is coloured; Offline is neutral, never an error. */
export const PRESENCE: Record<Presence, { label: string; tone: Tone }> = {
  online: { label: 'Online', tone: 'success' },
  offline: { label: 'Offline', tone: 'neutral' },
  unknown: { label: 'Sconosciuto', tone: 'unknown' },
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

export const ENROLLMENT_TONE: Record<Enrollment, Tone> = {
  pending: 'neutral',
  registered: 'neutral',
  adopting: 'primary',
  adopted: 'success',
  failed: 'destructive',
  rejected: 'unknown',
  revoked: 'unknown',
};

/** Devices that can be adopted: approved and not converted yet, or a failed adoption to retry. */
export const ADOPTABLE: Enrollment[] = ['registered', 'failed'];

export type ConfigState =
  | 'none'
  | 'error'
  | 'reboot'
  | 'logout'
  | 'outdated'
  | 'applied'
  | 'applying'
  | 'waiting';

export const CONFIG_STATE: Record<ConfigState, { label: string; tone: Tone }> =
  {
    none: { label: 'Senza profilo', tone: 'neutral' },
    error: { label: 'Errore', tone: 'destructive' },
    reboot: { label: 'Riavvio richiesto', tone: 'warning' },
    logout: { label: 'Nuovo accesso richiesto', tone: 'warning' },
    outdated: { label: 'Agent da aggiornare', tone: 'warning' },
    applied: { label: 'Applicata', tone: 'success' },
    applying: { label: 'In corso', tone: 'primary' },
    waiting: { label: 'In attesa di connessione', tone: 'neutral' },
  };

/**
 * Configuration state of an adopted device (UI.md §6.2): desired, received and applied revisions are
 * separate facts; "Applicata" only when the agent verified the desired revision.
 */
export function configStateKey(device: DeviceSummary): ConfigState {
  if (!device.profile) return 'none';
  // Also a failed Sincronizza of the revision already applied: the agent could not verify it.
  if (device.configError) return 'error';
  if (device.appliedRevision === device.desiredRevision) {
    if (device.pendingReboot) return 'reboot';
    if (device.pendingLogout) return 'logout';
    // An agent before slice 06 applies the revision without the desktop policy.
    if (!device.capabilities.includes('desktop')) return 'outdated';
    return 'applied';
  }
  return device.presence === 'online' ? 'applying' : 'waiting';
}

export const configState = (device: DeviceSummary) =>
  CONFIG_STATE[configStateKey(device)].label;

/** RDP session states (protocol/v1/status.schema.json, status.rdp), from the agent's evidence. */
export const RDP_STATE: Record<RdpStatus['state'], string> = {
  not_configured: 'Nessun server RDP configurato',
  stopped: 'Non avviata: nessun accesso dell’account operativo',
  connecting: 'In connessione o in attesa delle credenziali',
  connected: 'Connessa',
  disconnected: 'Non connessa',
  paused:
    'In pausa dopo troppi avvii ravvicinati: nuovo tentativo entro 2 minuti',
  unknown: 'Non verificabile: dettagli nel registro dell’agent',
};

/** FreeRDP error codes in plain words; any other code is shown as it is. */
const RDP_ERROR: Record<string, string> = {
  ERRCONNECT_LOGON_FAILURE: 'credenziali Windows rifiutate',
  ERRCONNECT_WRONG_PASSWORD: 'password Windows errata',
  ERRCONNECT_AUTHENTICATION_FAILED: 'autenticazione non riuscita',
  ERRCONNECT_PASSWORD_EXPIRED: 'password Windows scaduta',
  ERRCONNECT_PASSWORD_CERTAINLY_EXPIRED: 'password Windows scaduta',
  ERRCONNECT_PASSWORD_MUST_CHANGE: 'password Windows da cambiare',
  ERRCONNECT_ACCOUNT_LOCKED_OUT: 'account Windows bloccato',
  ERRCONNECT_ACCOUNT_DISABLED: 'account Windows disattivato',
  ERRCONNECT_ACCOUNT_EXPIRED: 'account Windows scaduto',
  ERRCONNECT_ACCOUNT_RESTRICTION: 'account Windows con restrizioni di accesso',
  ERRCONNECT_CONNECT_CANCELLED: 'connessione annullata dall’utente',
  ERRCONNECT_CONNECT_TRANSPORT_FAILED:
    'connessione chiusa dal server o dalla rete',
  ERRCONNECT_CONNECT_FAILED: 'server RDS non raggiungibile',
  ERRCONNECT_DNS_NAME_NOT_FOUND: 'nome del server RDS non trovato',
  ERRCONNECT_TLS_CONNECT_FAILED: 'connessione TLS non riuscita',
  ERRCONNECT_SECURITY_NEGO_CONNECT_FAILED:
    'modalità di sicurezza non accettata dal server',
  ERRCONNECT_ACTIVATION_TIMEOUT: 'attivazione della sessione scaduta',
  ERRINFO_LOGOFF_BY_USER: 'disconnessione da Windows (logoff)',
  ERRINFO_RPC_INITIATED_DISCONNECT: 'sessione disconnessa dal server',
  ERRINFO_RPC_INITIATED_DISCONNECT_BYUSER: 'sessione disconnessa da Windows',
  ERRINFO_DISCONNECTED_BY_OTHERCONNECTION:
    'sessione aperta da un’altra postazione',
  ERRINFO_IDLE_TIMEOUT: 'sessione chiusa per inattività',
  ERRINFO_LOGON_TIMEOUT: 'tempo per l’accesso scaduto',
  CERTIFICATE_NAME_MISMATCH:
    'il certificato non corrisponde al nome del server',
  NEW_HOST_IDENTIFICATION: 'certificato del server cambiato',
};

export const rdpError = (code: string) => RDP_ERROR[code] ?? code;

export const ACTIVITY_TYPE: Record<ActivityType, string> = {
  adopt: 'Adozione',
  config_apply: 'Applicazione configurazione',
  reboot: 'Riavvio',
  shutdown: 'Spegnimento',
  agent_restart: 'Riavvio dell’agent',
  assist_open: 'Apertura assistenza',
  assist_close: 'Chiusura assistenza',
  inventory_refresh: 'Aggiornamento inventario',
  logs_read: 'Lettura log',
  logs_follow: 'Log in tempo reale',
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
  shutdown: 'spegnimento',
  restart: 'riavvio dell’agent',
  apply: 'applicazione',
  verify: 'verifica',
};

/** Who asked for an activity; none means the server itself. */
export const actor = (activity: ActivitySummary) =>
  activity.actor?.name ?? 'Sistema';

const OPEN: TargetState[] = ['queued', 'dispatched', 'accepted', 'running'];
export const isOpen = (target: TargetSummary) => OPEN.includes(target.state);

export const targetTone = (target: TargetSummary): Tone =>
  target.state === 'failed' || target.state === 'expired'
    ? 'destructive'
    : target.state === 'succeeded'
      ? 'success'
      : 'primary';

/** Outcome of an activity over its devices (UI.md §5.12): counts, "con errori" when outcomes are mixed. */
export function activityOutcome(targets: TargetSummary[]): {
  label: string;
  tone: Tone;
  detail: string;
} {
  const open = targets.filter(isOpen).length;
  const succeeded = targets.filter((t) => t.state === 'succeeded').length;
  const failed = targets.length - open - succeeded;
  const [label, tone]: [string, Tone] =
    open > 0
      ? ['In corso', 'primary']
      : failed === 0
        ? ['Completata', 'success']
        : succeeded === 0
          ? ['Fallita', 'destructive']
          : ['Completata con errori', 'warning'];
  const detail = [
    open > 0 && `${open} in corso`,
    succeeded > 0 && `${succeeded} completate`,
    failed > 0 && `${failed} non riuscite`,
  ]
    .filter(Boolean)
    .join(' · ');
  return { label, tone, detail };
}
