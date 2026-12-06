import type {
  ActivitySummary,
  ActivityType,
  TargetState,
  TargetSummary,
} from '../../../server/src/activities/activities.types';
import {
  compareVersions,
  type DeviceSummary,
  type Enrollment,
  type Presence,
  type RdpStatus,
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

/**
 * Adoption (UI.md §6.2, #96): taking the device in charge, approved from its row. The one-time destructive
 * preparation (registered → adopting → adopted) is part of the configuration state, not of the adoption.
 */
export const ADOPTION = {
  pending: { label: 'In attesa di adozione', tone: 'primary' },
  adopted: { label: 'Adottato', tone: 'success' },
  rejected: { label: 'Rifiutato', tone: 'unknown' },
  revoked: { label: 'Revocato', tone: 'unknown' },
  removed: { label: 'Rimosso', tone: 'unknown' },
} satisfies Record<string, { label: string; tone: Tone }>;
export type Adoption = keyof typeof ADOPTION;

export const adoption = (enrollment: Enrollment): Adoption =>
  enrollment === 'pending' ||
  enrollment === 'rejected' ||
  enrollment === 'revoked' ||
  enrollment === 'removed'
    ? enrollment
    : 'adopted';

/** Devices the console manages: approved, not revoked or removed; pending requests are apart. */
export const MANAGED: Enrollment[] = [
  'registered',
  'adopting',
  'adopted',
  'failed',
];

/** Adopted devices whose workstation can be prepared: not converted yet, or a failed preparation to retry. */
export const ADOPTABLE: Enrollment[] = ['registered', 'failed'];

export type ConfigState =
  | 'unprepared'
  | 'preparing'
  | 'prepare_failed'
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
    unprepared: { label: 'Da configurare', tone: 'neutral' },
    preparing: { label: 'Configurazione postazione in corso', tone: 'primary' },
    prepare_failed: {
      label: 'Configurazione postazione non riuscita',
      tone: 'destructive',
    },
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
 * Configuration state of an adopted device (UI.md §6.2): first the one-time preparation, then desired, received
 * and applied revisions as separate facts; "Applicata" only when the agent verified the desired revision.
 * None while the device waits for adoption or after a rejection or revocation.
 */
export function configStateKey(device: DeviceSummary): ConfigState | undefined {
  switch (device.enrollment) {
    case 'registered':
      // The effective profile is only desired here: nothing is applied before the preparation.
      return device.profile ? 'unprepared' : 'none';
    case 'adopting':
      return 'preparing';
    case 'failed':
      return 'prepare_failed';
    case 'adopted':
      break;
    default:
      return undefined;
  }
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

export const configState = (device: DeviceSummary) => {
  const key = configStateKey(device);
  return key ? CONFIG_STATE[key].label : '—';
};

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
  adopt: 'Configurazione postazione',
  config_apply: 'Applicazione configurazione',
  reboot: 'Riavvio',
  shutdown: 'Spegnimento',
  agent_restart: 'Riavvio dell’agent',
  assist_open: 'Apertura assistenza',
  assist_close: 'Chiusura assistenza',
  inventory_refresh: 'Aggiornamento inventario',
  logs_read: 'Lettura log',
  logs_follow: 'Log in tempo reale',
  agent_update: 'Aggiornamento agent',
};

export const TARGET_STATE: Record<TargetState, string> = {
  queued: 'In attesa',
  dispatched: 'Inviata',
  accepted: 'Ricevuta',
  running: 'In esecuzione',
  succeeded: 'Completata',
  failed: 'Fallita',
  expired: 'Scaduta',
  unconfirmed: 'Esito non confermabile',
};

/** Phases the agent reports (protocol/v1/result.schema.json). */
export const PHASE: Record<string, string> = {
  preflight: 'controlli preliminari',
  accounts: 'account',
  cleanup: 'pulizia',
  reboot: 'riavvio',
  shutdown: 'spegnimento',
  restart: 'riavvio dell’agent',
  download: 'download',
  install: 'installazione',
  apply: 'applicazione',
  verify: 'verifica',
};

/** Who asked for an activity; none means the server itself. */
export const actor = (activity: ActivitySummary) =>
  activity.actor?.name ?? 'Sistema';

const OPEN: TargetState[] = ['queued', 'dispatched', 'accepted', 'running'];
export const isOpen = (target: TargetSummary) => OPEN.includes(target.state);

/**
 * The agent against the version the server offers (#50): updating, updated, failed, to update (remotely or by hand
 * with the install command). null without a version to compare, or for an agent newer than the package.
 */
export function agentStatus(
  device: DeviceSummary,
  available: string | undefined,
): { label: string; tone: Tone } | null {
  const update = device.agentUpdate;
  if (update && OPEN.includes(update.state)) {
    return { label: `In aggiornamento a ${update.version}`, tone: 'primary' };
  }
  const order = available && compareVersions(device.agentVersion, available);
  if (order === 0) return { label: 'Aggiornato', tone: 'success' };
  if (typeof order !== 'number' || order > 0) return null;
  if (update && update.version === available && update.state !== 'succeeded') {
    return { label: 'Aggiornamento non riuscito', tone: 'destructive' };
  }
  return {
    label: device.capabilities.includes('agent_update')
      ? `Da aggiornare a ${available}`
      : `Da aggiornare a ${available} con il comando di installazione`,
    tone: 'warning',
  };
}

/** Why Aggiorna agent leaves a device out (#50), as the bulk list says it; the server checks again. */
export function updateExclusion(
  device: DeviceSummary,
  available: string | undefined,
): string | undefined {
  if (!available) return 'pacchetto non disponibile sul server';
  if (!device.capabilities.includes('agent_update')) {
    return 'da aggiornare con il comando di installazione';
  }
  const order = compareVersions(device.agentVersion, available);
  if (order === 0) return 'già aggiornato';
  if (order === null || order > 0)
    return `agent ${device.agentVersion} più recente`;
  if (device.assist.session) return 'assistenza in corso';
}

/** Agents without agent_update are updated once by hand (#50): the installer keeps identity and configuration. */
export const MANUAL_UPDATE =
  'Un agent che non si aggiorna da remoto si aggiorna una volta eseguendo sul PC il comando di Aggiungi dispositivo (pagina Dispositivi): conserva identità e configurazione.';

export const targetTone = (target: TargetSummary): Tone =>
  target.state === 'failed' || target.state === 'expired'
    ? 'destructive'
    : target.state === 'succeeded'
      ? 'success'
      : target.state === 'unconfirmed'
        ? 'warning'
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
