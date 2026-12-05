import {
  type ConfigValue,
  FIELDS,
} from '../../../server/src/config/config-schema';

export const BY_KEY = Object.fromEntries(
  FIELDS.map((field) => [field.key, field]),
);

export const FIELD_LABELS = Object.fromEntries(
  FIELDS.map((field) => [field.key, field.label]),
);

/** A configuration value as text; null = no value (no profile). A certificate is not spelled out. */
export function showValue(key: string, value: ConfigValue | null): string {
  const field = BY_KEY[key];
  if (value === null) return '—';
  if (typeof value === 'boolean') return value ? 'Sì' : 'No';
  if (field?.image) return value ? 'immagine caricata' : 'nessuna immagine';
  if (value === '') return 'vuoto';
  if (field?.multiline) return 'caricato';
  return field?.options?.[value] ?? value;
}
