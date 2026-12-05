import {
  type ConfigValue,
  FIELDS,
} from '../../../server/src/config/config-schema';

export const FIELD_LABELS = Object.fromEntries(
  FIELDS.map((field) => [field.key, field.label]),
);

/** A configuration value as text; null = no value (no profile). */
export const showValue = (value: ConfigValue | null) =>
  value === null ? '—' : value === true ? 'Sì' : value === false ? 'No' : value;
