import type {
  AccessControlProvider,
  AuthProvider,
  HttpError,
  I18nProvider,
} from '@refinedev/core';
import simpleRest from '@refinedev/simple-rest';
import axios from 'axios';
import { createAuthClient } from 'better-auth/client';
import type { Role } from '../../server/src/auth/roles';
import {
  AUTH_ERROR_MESSAGES,
  TOO_MANY_REQUESTS_MESSAGE,
} from '../../server/src/auth/messages';

export const authClient = createAuthClient();

export interface Identity {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Amministratore',
  technician: 'Tecnico',
  viewer: 'Sola lettura',
};

export function authErrorMessage(error: {
  code?: string;
  status: number;
}): string {
  if (error.status === 429) return TOO_MANY_REQUESTS_MESSAGE;
  return (
    (error.code && AUTH_ERROR_MESSAGES[error.code]) ??
    `Errore del server (HTTP ${error.status}).`
  );
}

// One session lookup shared by route checks, identity and access control; reset whenever it may have changed.
let session: Promise<Identity | null> | undefined;
export function currentUser(): Promise<Identity | null> {
  session ??= authClient.getSession().then(({ data, error }) => {
    if (error) {
      session = undefined;
      throw new Error(authErrorMessage(error));
    }
    if (!data) return null;
    // role comes from the admin plugin, which the client does not load.
    const { id, name, email, role } = data.user as typeof data.user & {
      role: Role;
    };
    return { id, name, email, role };
  });
  return session;
}
export function forgetSession(): void {
  session = undefined;
}

async function setupRequired(): Promise<boolean> {
  const { data } = await axios.get<{ required: boolean }>('/api/setup');
  return data.required;
}

export const authProvider: AuthProvider = {
  login: async ({ email, password }: { email: string; password: string }) => {
    const { error } = await authClient.signIn.email({ email, password });
    forgetSession(); // also drops a lookup cached while signing in
    return error
      ? {
          success: false,
          error: {
            name: 'Accesso non riuscito',
            message: authErrorMessage(error),
          },
        }
      : { success: true, redirectTo: '/' };
  },
  logout: async () => {
    await authClient.signOut();
    forgetSession();
    return { success: true, redirectTo: '/login' };
  },
  check: async () => {
    if (await currentUser()) return { authenticated: true };
    return {
      authenticated: false,
      redirectTo: (await setupRequired()) ? '/setup' : '/login',
    };
  },
  getIdentity: () => currentUser(),
  getPermissions: async () => (await currentUser())?.role ?? null,
  onError: async (error: HttpError) => {
    if (error.statusCode === 401) {
      forgetSession();
      return { logout: true, redirectTo: '/login' };
    }
    return {};
  },
};

/** Mirrors the server's role checks so the console hides what a role cannot do; the server still enforces them. */
export const accessControlProvider: AccessControlProvider = {
  can: async ({ resource, action }) => {
    const role = (await currentUser())?.role;
    if (resource === 'users') return { can: role === 'admin' };
    if (resource === 'settings' && action === 'edit') {
      return { can: role === 'admin' };
    }
    // Sincronizza only re-applies what an admin configured; Riavvia, Spegni, Riavvia agent, Assistenza (SPEC 10).
    if (
      resource === 'devices' &&
      ['sync', 'power', 'assist'].includes(action)
    ) {
      return { can: role === 'admin' || role === 'technician' };
    }
    // Adding devices, their lifecycle and place; groups and profiles (SPEC 10).
    if (
      ['devices', 'groups', 'profiles'].includes(resource ?? '') &&
      action !== 'list' &&
      action !== 'show'
    ) {
      return { can: role === 'admin' };
    }
    return { can: role !== undefined };
  },
};

export const http = axios.create();
// Refine shows `message`; `errors` holds the per-field messages of a 400.
http.interceptors.response.use(undefined, (error) => {
  const body = error.response?.data as
    { message?: string; errors?: Record<string, string[]> } | undefined;
  const httpError: HttpError = {
    message:
      body?.message ??
      (error.response
        ? `Errore del server (HTTP ${error.response.status}).`
        : 'Server non raggiungibile.'),
    statusCode: error.response?.status ?? 0,
    errors: body?.errors,
  };
  return Promise.reject(httpError);
});

export const dataProvider = simpleRest('/api', http);

const TRANSLATIONS: Record<string, string> = {
  'actions.show': 'Dettaglio',
  'actions.edit': 'Modifica',
  'actions.create': 'Nuovo',
  'buttons.create': 'Nuovo',
  'buttons.save': 'Salva',
  'buttons.cancel': 'Annulla',
  'buttons.refresh': 'Aggiorna',
  'buttons.clear': 'Pulisci',
  'buttons.apply': 'Applica',
  'buttons.undo': 'Annulla',
  'table.filter.text.placeholder': 'Filtra…',
  'notifications.success': '', // description of save toasts: the title says it already
  'notifications.error': 'Errore ({{statusCode}})',
  'notifications.createSuccess': 'Creato',
  'notifications.createError': 'Creazione non riuscita',
  'notifications.editSuccess': 'Modifiche salvate',
  'notifications.editError': 'Salvataggio non riuscito',
  'notifications.undoable': 'Annullabile per {{seconds}} secondi',
  warnWhenUnsavedChanges:
    'Ci sono modifiche non salvate: uscire comunque dalla pagina?',
};

export const i18nProvider: I18nProvider = {
  translate: (key, options, defaultMessage) => {
    // Refine also calls translate(key, defaultMessage), e.g. for the document title.
    const fallback = typeof options === 'string' ? options : defaultMessage;
    const text = TRANSLATIONS[key] ?? fallback ?? key;
    return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
      String((options as Record<string, unknown> | undefined)?.[name] ?? ''),
    );
  },
  changeLocale: async () => undefined,
  getLocale: () => 'it',
};
