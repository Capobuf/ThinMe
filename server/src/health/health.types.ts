export type ComponentStatus = 'up' | 'down';

export interface HealthResponse {
  status: 'ok' | 'error';
  database: ComponentStatus;
  broker: ComponentStatus;
}
