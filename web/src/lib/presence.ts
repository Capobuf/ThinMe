import {
  CircleCheck,
  CircleHelp,
  CircleMinus,
  type LucideIcon,
} from 'lucide-react';
import type {
  Enrollment,
  Presence,
} from '../../../server/src/devices/devices.types';

/** Presence labels (UI.md §6.2): only Online is coloured; Offline is neutral, never an error. */
export const PRESENCE: Record<
  Presence,
  { label: string; icon: LucideIcon; className: string }
> = {
  online: { label: 'Online', icon: CircleCheck, className: 'text-success' },
  offline: {
    label: 'Offline',
    icon: CircleMinus,
    className: 'text-muted-foreground',
  },
  unknown: {
    label: 'Sconosciuto',
    icon: CircleHelp,
    className: 'text-muted-foreground',
  },
};

/** Lifecycle labels (UI.md §6.2): approved but not converted is still waiting for adoption. */
export const ENROLLMENT: Record<Enrollment, string> = {
  pending: 'In attesa di approvazione',
  registered: 'In attesa di adozione',
  rejected: 'Rifiutato',
  revoked: 'Revocato',
};
