/** Italian text for the Better Auth error codes the console can show; also used by the web app. */
export const AUTH_ERROR_MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'Email o password non validi.',
  INVALID_EMAIL: 'Indirizzo email non valido.',
  INVALID_PASSWORD: 'Password non valida.',
  BANNED_USER: 'Account disattivato: rivolgiti a un amministratore.',
  PASSWORD_TOO_SHORT: 'La password deve avere almeno 8 caratteri.',
  PASSWORD_TOO_LONG: 'La password può avere al massimo 128 caratteri.',
  USER_ALREADY_EXISTS: 'Esiste già un utente con questa email.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    'Esiste già un utente con questa email.',
  YOU_CANNOT_BAN_YOURSELF: 'Non puoi disattivare il tuo account.',
  USER_NOT_FOUND: 'Utente non trovato.',
  INVALID_ORIGIN: "Richiesta da un'origine non consentita.",
  MISSING_OR_NULL_ORIGIN: "Richiesta da un'origine non consentita.",
  SESSION_EXPIRED: 'Sessione scaduta: accedi di nuovo.',
};

export const TOO_MANY_REQUESTS_MESSAGE =
  'Troppi tentativi: riprova tra qualche secondo.';
