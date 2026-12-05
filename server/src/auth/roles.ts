/** The fixed console roles (SPEC 10): Amministratore, Tecnico, Sola lettura. Shared with the web app. */
export const ROLES = ['admin', 'technician', 'viewer'] as const;
export type Role = (typeof ROLES)[number];
