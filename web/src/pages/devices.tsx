import { useTable } from '@refinedev/react-table';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';
import { DataTable } from '@/components/refine-ui/data-table/data-table';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
import { PRESENCE } from '@/lib/presence';
import { cn } from '@/lib/utils';
import type {
  DeviceSummary,
  Presence,
} from '../../../server/src/devices/devices.types';
import { useLiveDevices } from '../hooks/use-live-devices';

const dateTime = new Intl.DateTimeFormat('it-IT', {
  dateStyle: 'short',
  timeStyle: 'medium',
});

function PresenceLabel({ presence }: { presence: Presence }) {
  const { label, icon: Icon, className } = PRESENCE[presence];
  return (
    <span className="flex items-center gap-1.5">
      <Icon aria-hidden className={cn('size-4', className)} />
      {label}
    </span>
  );
}

export function StaleNotice({ live }: { live: boolean }) {
  if (live) return null;
  return (
    <p role="status" className="rounded-lg border px-4 py-3 text-sm">
      Aggiornamento in tempo reale interrotto: lo stato mostrato potrebbe non
      essere attuale. Riconnessione in corso…
    </p>
  );
}

/** Device list (UI.md §5.3, TM-05 scope): live presence, no tree, toolbar or actions yet. */
export function Devices() {
  const live = useLiveDevices();
  const columns = useMemo<ColumnDef<DeviceSummary>[]>(
    () => [
      { id: 'name', accessorKey: 'name', header: 'Nome' },
      {
        id: 'presence',
        header: 'Stato',
        cell: ({ row }) => <PresenceLabel presence={row.original.presence} />,
      },
      {
        id: 'presenceChangedAt',
        header: 'Ultimo cambio di stato',
        cell: ({ row }) => (
          <time dateTime={row.original.presenceChangedAt}>
            {dateTime.format(new Date(row.original.presenceChangedAt))}
          </time>
        ),
      },
      {
        id: 'agentVersion',
        header: 'Versione agent',
        cell: ({ row }) => row.original.agentVersion ?? '—',
      },
    ],
    [],
  );
  // The whole fleet in one response, as the server sends it; no sorting or filters yet.
  const table = useTable<DeviceSummary>({
    columns,
    enableSorting: false,
    refineCoreProps: {
      resource: 'devices',
      pagination: { mode: 'off' },
      syncWithLocation: false,
    },
  });

  return (
    <ListView>
      <ListViewHeader title="Dispositivi" />
      <StaleNotice live={live} />
      <DataTable
        table={table}
        paginated={false}
        empty="Nessun dispositivo registrato. I dispositivi si registrano dall'host con il comando indicato nel README."
      />
    </ListView>
  );
}
