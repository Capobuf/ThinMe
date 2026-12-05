/**
 * The configuration schema (SPEC 12.2): every field of a profile is defined here once, and the console's
 * editor renders from the same list. Profiles hold a value for every field; group and device overrides hold
 * only the customised ones (absent key = inherit).
 *
 * Adding a field: add it to FIELDS and write a migration that gives existing profiles its default.
 * Credentials are not configuration values: they never go in this schema or in the JSON it validates.
 */
export type ConfigValue = boolean | string;
export type ConfigValues = Record<string, ConfigValue>;

export const SECTIONS = {
  session: 'Sessione e account',
  rdp: 'Connessione RDP',
} as const;

export interface ConfigField {
  key: string;
  section: keyof typeof SECTIONS;
  label: string;
  /** Consequences or limits that the label cannot say. */
  description?: string;
  default: ConfigValue;
  /** For strings: the error message of an invalid value. */
  check?: (value: string) => string | undefined;
  /** For strings with a fixed set of values: value → label. */
  options?: Record<string, string>;
  /** For strings of several lines, such as a PEM certificate. */
  multiline?: boolean;
  /** The field has an effect only with these values of the other fields; the editor hides it otherwise. */
  appliesWhen?: (config: ConfigValues) => boolean;
}

function accountName(value: string): string | undefined {
  return /^[a-z][a-z0-9-]{0,30}$/.test(value)
    ? undefined
    : 'Da 1 a 31 caratteri: lettere minuscole, cifre e trattini, con una lettera iniziale.';
}

const DNS_LABEL = '[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?';
const HOST = new RegExp(`^(?=.{1,253}$)${DNS_LABEL}(\\.${DNS_LABEL})*$`);

const host = (value: string) =>
  value === '' || HOST.test(value)
    ? undefined
    : 'Nome DNS o indirizzo IPv4, senza porta.';

const port = (value: string) =>
  /^[1-9][0-9]{0,4}$/.test(value) && Number(value) <= 65535
    ? undefined
    : 'Un numero da 1 a 65535.';

const domain = (value: string) =>
  /^([A-Za-z0-9][A-Za-z0-9._-]{0,252})?$/.test(value)
    ? undefined
    : 'Lettere, cifre, punti, trattini e trattini bassi.';

const certificate = (value: string) =>
  value === '' ||
  /^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*$/.test(
    value,
  )
    ? undefined
    : 'Un solo certificato in formato PEM (-----BEGIN CERTIFICATE-----).';

const rdpConfigured = (config: ConfigValues) => config['rdp.host'] !== '';

export const FIELDS: ConfigField[] = [
  {
    key: 'session.autologin',
    section: 'session',
    label: 'Accesso automatico',
    description:
      "L'account operativo entra senza password all'avvio. Se disattivato, accede con la password.",
    default: true,
  },
  {
    key: 'session.requirePasswordChange',
    section: 'session',
    label: 'Cambio password al primo accesso',
    description:
      'La password scelta dall’utente resta sul dispositivo: non viene raccolta né ripristinata.',
    default: false,
    appliesWhen: (config) => config['session.autologin'] === false,
  },
  {
    key: 'session.userName',
    section: 'session',
    label: 'Account operativo',
    description: 'Nome dell’account locale senza privilegi.',
    default: 'utente',
    check: accountName,
  },
  {
    key: 'session.adminName',
    section: 'session',
    label: 'Account amministratore locale',
    default: 'thinme-admin',
    check: accountName,
  },
  {
    key: 'rdp.host',
    section: 'rdp',
    label: 'Server RDS',
    description:
      'Nome DNS o indirizzo IPv4. Se il certificato è emesso per il nome, usare il nome. Vuoto: nessuna connessione RDP.',
    default: '',
    check: host,
  },
  {
    key: 'rdp.port',
    section: 'rdp',
    label: 'Porta',
    default: '3389',
    check: port,
    appliesWhen: rdpConfigured,
  },
  {
    key: 'rdp.domain',
    section: 'rdp',
    label: 'Dominio',
    description:
      'Facoltativo. Preferire il nome DNS del dominio: con il nome NetBIOS l’autenticazione Kerberos non riesce.',
    default: '',
    check: domain,
    appliesWhen: rdpConfigured,
  },
  {
    key: 'rdp.security',
    section: 'rdp',
    label: 'Sicurezza',
    description:
      'Una modalità esplicita solo se il server la richiede: non viene mai ridotta in automatico dopo un errore.',
    default: 'auto',
    options: {
      auto: 'Negoziazione automatica',
      nla: 'NLA',
      tls: 'TLS',
      rdp: 'RDP (legacy)',
    },
    appliesWhen: rdpConfigured,
  },
  {
    key: 'rdp.certificate',
    section: 'rdp',
    label: 'Certificato del server',
    description:
      'Se il certificato non è attendibile Remmina chiede all’utente se accettarlo. Ignorarlo espone a intercettazioni.',
    default: 'system',
    options: {
      system: 'Verificato con le CA del sistema',
      pinned: 'Attendibile se uguale al certificato caricato',
      ignore: 'Ignorato',
    },
    appliesWhen: rdpConfigured,
  },
  {
    key: 'rdp.certificatePem',
    section: 'rdp',
    label: 'Certificato attendibile',
    description:
      'Il certificato del server in formato PEM. Un certificato autofirmato cambia al rinnovo: va caricato di nuovo prima della scadenza.',
    default: '',
    check: certificate,
    multiline: true,
    appliesWhen: (config) =>
      rdpConfigured(config) && config['rdp.certificate'] === 'pinned',
  },
  {
    key: 'rdp.allMonitors',
    section: 'rdp',
    label: 'Tutti i monitor',
    description: 'Se disattivato, la sessione usa il monitor principale.',
    default: false,
    appliesWhen: rdpConfigured,
  },
  {
    key: 'rdp.clipboard',
    section: 'rdp',
    label: 'Appunti condivisi',
    default: true,
    appliesWhen: rdpConfigured,
  },
  {
    key: 'rdp.audio',
    section: 'rdp',
    label: 'Audio e microfono',
    description:
      'Remmina li attiva insieme: per bloccare il solo microfono usare le policy del server RDS.',
    default: true,
    appliesWhen: rdpConfigured,
  },
  {
    key: 'rdp.printers',
    section: 'rdp',
    label: 'Stampanti locali',
    default: false,
    appliesWhen: rdpConfigured,
  },
  {
    key: 'rdp.reconnect',
    section: 'rdp',
    label: 'Riconnessione automatica',
    description:
      'Dopo una caduta di rete: fino a 20 tentativi, uno ogni 5 secondi.',
    default: true,
    appliesWhen: rdpConfigured,
  },
  {
    key: 'rdp.desktopAccess',
    section: 'rdp',
    label: 'Accesso al desktop locale',
    description:
      'Consente di uscire dallo schermo intero con Ctrl destro + F9 e di tornare alla stessa sessione. Se disattivato, le scorciatoie da tastiera vanno al server.',
    default: false,
    appliesWhen: rdpConfigured,
  },
  {
    key: 'rdp.rememberPassword',
    section: 'rdp',
    label: 'Ricorda password',
    description:
      'L’utente può salvarla nel portachiavi del dispositivo, mai sul server ThinMe. Solo con l’accesso con password: con l’accesso automatico il portachiavi resta bloccato.',
    default: false,
    appliesWhen: (config) =>
      rdpConfigured(config) && config['session.autologin'] === false,
  },
];

export const DEFAULT_CONFIG: ConfigValues = Object.fromEntries(
  FIELDS.map((field) => [field.key, field.default]),
);

/**
 * Errors by field key for the values of a profile (complete) or of an override (sparse).
 * Unknown keys and wrong types are errors: nothing is dropped or coerced.
 */
export function validateValues(
  values: Record<string, unknown>,
  complete: boolean,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const key of Object.keys(values)) {
    if (!FIELDS.some((field) => field.key === key)) {
      errors[key] = 'Campo non previsto.';
    }
  }
  for (const field of FIELDS) {
    const value = values[field.key];
    if (value === undefined) {
      if (complete) errors[field.key] = 'Campo obbligatorio.';
    } else if (typeof value !== typeof field.default) {
      errors[field.key] = 'Valore non valido.';
    } else if (typeof value === 'string') {
      const error = field.options
        ? value in field.options
          ? undefined
          : 'Valore non previsto.'
        : field.check?.(value);
      if (error) errors[field.key] = error;
    }
  }
  return errors;
}

/** Errors by field key for combinations of fields in an effective configuration. */
export function validateConfig(config: ConfigValues): Record<string, string> {
  const errors: Record<string, string> = {};
  if (config['session.userName'] === config['session.adminName']) {
    errors['session.adminName'] =
      'Deve essere diverso dal nome dell’account operativo.';
  }
  if (
    config['rdp.host'] !== '' &&
    config['rdp.certificate'] === 'pinned' &&
    config['rdp.certificatePem'] === ''
  ) {
    errors['rdp.certificatePem'] = 'Carica il certificato del server.';
  }
  return errors;
}
