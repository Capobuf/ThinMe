import type { Role } from '../auth/roles.js';

// Response shapes, shared with the web app; `!` because the web build checks property initialization.
export class UserSummary {
  id!: string;
  name!: string;
  email!: string;
  role!: Role;
  active!: boolean;
  createdAt!: string;
}
