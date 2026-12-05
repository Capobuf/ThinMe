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

export const SECTIONS = { session: 'Sessione e account' } as const;

export interface ConfigField {
  key: string;
  section: keyof typeof SECTIONS;
  label: string;
  /** Consequences or limits that the label cannot say. */
  description?: string;
  default: ConfigValue;
  /** For strings: the error message of an invalid value. */
  check?: (value: string) => string | undefined;
  /** The field has an effect only with these values of the other fields; the editor hides it otherwise. */
  appliesWhen?: (config: ConfigValues) => boolean;
}

function accountName(value: string): string | undefined {
  return /^[a-z][a-z0-9-]{0,30}$/.test(value)
    ? undefined
    : 'Da 1 a 31 caratteri: lettere minuscole, cifre e trattini, con una lettera iniziale.';
}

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
      const error = field.check?.(value);
      if (error) errors[field.key] = error;
    }
  }
  return errors;
}

/** Errors by field key for combinations of fields in an effective configuration. */
export function validateConfig(config: ConfigValues): Record<string, string> {
  return config['session.userName'] === config['session.adminName']
    ? {
        'session.adminName':
          'Deve essere diverso dal nome dell’account operativo.',
      }
    : {};
}
