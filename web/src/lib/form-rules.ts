// Client-side checks with the server's limits (server DTOs), so errors show before sending.
export const REQUIRED = 'Campo obbligatorio.';

export const maxLength = (value: number) => ({
  value,
  message: `Al massimo ${value} caratteri.`,
});

export const TEXT_RULES = { required: REQUIRED, maxLength: maxLength(100) };

export const EMAIL_RULES = {
  required: REQUIRED,
  maxLength: maxLength(254),
  pattern: {
    value: /^[^\s@]+@[^\s@]+$/,
    message: 'Indirizzo email non valido.',
  },
};

export const URL_RULES = {
  required: REQUIRED,
  maxLength: maxLength(200),
  pattern: {
    value: /^https?:\/\/[^\s/]+/,
    message: 'Usa un indirizzo http:// o https://.',
  },
};

export const PASSWORD_RULES = {
  required: REQUIRED,
  minLength: { value: 8, message: 'Almeno 8 caratteri.' },
  maxLength: maxLength(128),
};
