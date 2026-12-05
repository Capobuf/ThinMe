import {
  CircleCheck,
  CircleHelp,
  CircleMinus,
  type LucideIcon,
} from 'lucide-react';
import type { Presence } from '../../../server/src/devices/devices.types';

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
