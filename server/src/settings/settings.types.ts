// Response shapes, shared with the web app; `!` because the web build checks property initialization.
export class GeneralSettings {
  id!: 'general';
  companyName!: string | null;
  managerUrl!: string | null;
}
