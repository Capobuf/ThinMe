import { useOne } from '@refinedev/core';
import { useTable } from '@refinedev/react-table';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { DataTable } from '@/components/refine-ui/data-table/data-table';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { ACTIVITY_TYPE, PHASE, TARGET_STATE } from '@/lib/presence';
import { cn } from '@/lib/utils';
import type {
  ActivitySummary,
  TargetState,
  TargetSummary,
} from '../../../server/src/activities/activities.types';
import type { DeviceSummary } from '../../../server/src/devices/devices.types';
import { useLiveDevices } from '../hooks/use-live-devices';
import { DateTime, StaleNotice } from './devices';

const OPEN: TargetState[] = ['queued', 'dispatched', 'accepted', 'running'];

/** State of one device's command, with the phase the agent last reported and its error. */
export function TargetStatus({ target }: { target: TargetSummary }) {
  const phase = target.phase && PHASE[target.phase];
  return (
    <div className="flex flex-col">
      <span
        className={cn(
          (target.state === 'failed' || target.state === 'expired') &&
            'text-destructive',
        )}
      >
        {TARGET_STATE[target.state]}
        {phase &&
          (OPEN.includes(target.state) || target.error) &&
          ` · ${phase}`}
      </span>
      {target.error && (
        <span className="text-xs whitespace-normal text-muted-foreground">
          {target.error}
        </span>
      )}
    </div>
  );
}

/** Outcome of an activity over its devices (UI.md §5.12): counts, "con errori" when outcomes are mixed. */
function ActivityStatus({ targets }: { targets: TargetSummary[] }) {
  if (targets.length === 1) return <TargetStatus target={targets[0]} />;
  const count = (states: TargetState[]) =>
    targets.filter((target) => states.includes(target.state)).length;
  const open = count(OPEN);
  const succeeded = count(['succeeded']);
  const failed = targets.length - open - succeeded;
  const label =
    open > 0
      ? 'In corso'
      : failed === 0
        ? 'Completata'
        : succeeded === 0
          ? 'Fallita'
          : 'Completata con errori';
  return (
    <div className="flex flex-col">
      <span className={cn(failed > 0 && open === 0 && 'text-destructive')}>
        {label}
      </span>
      <span className="text-xs text-muted-foreground">
        {[
          open > 0 && `${open} in corso`,
          succeeded > 0 && `${succeeded} completate`,
          failed > 0 && `${failed} non riuscite`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
    </div>
  );
}

const actor = (activity: ActivitySummary) => activity.actor?.name ?? 'Sistema';

/** Attività (UI.md §5.12): adoptions, configuration pushes and power commands, newest first; `?device=` filters one device. */
export function Activities() {
  const live = useLiveDevices();
  const [params, setParams] = useSearchParams();
  const deviceId = params.get('device');
  const device = useOne<DeviceSummary>({
    resource: 'devices',
    id: deviceId ?? '',
    queryOptions: { enabled: !!deviceId },
  }).result;

  return (
    <ListView>
      <ListViewHeader title="Attività" />
      <StaleNotice live={live} />
      {deviceId && (
        <div className="flex items-center gap-3 text-sm">
          <span>
            Attività di{' '}
            <Link
              to={`/devices/${deviceId}`}
              className="font-medium hover:underline"
            >
              {device?.name ?? 'un dispositivo'}
            </Link>
          </span>
          <Button variant="outline" size="sm" onClick={() => setParams({})}>
            Mostra tutte
          </Button>
        </div>
      )}
      <ActivityTable deviceId={deviceId} />
    </ListView>
  );
}

/** The activities table with the detail sheet; with `deviceId`, one device's (also its detail page's tab). */
export function ActivityTable({ deviceId }: { deviceId: string | null }) {
  const [openId, setOpenId] = useState<string>();
  const columns = useMemo<ColumnDef<ActivitySummary>[]>(
    () => [
      {
        id: 'type',
        header: 'Operazione',
        size: 200,
        cell: ({ row, table }) => (
          <button
            type="button"
            className="font-medium hover:underline"
            onClick={() =>
              (table.options.meta as typeof setOpenId)(row.original.id)
            }
          >
            {ACTIVITY_TYPE[row.original.type]}
          </button>
        ),
      },
      {
        id: 'targets',
        header: 'Dispositivi',
        size: 180,
        cell: ({ row: { original } }) =>
          original.targets.length === 1 ? (
            <Link
              to={`/devices/${original.targets[0].device.id}`}
              className="hover:underline"
            >
              {original.targets[0].device.name}
            </Link>
          ) : (
            `${original.targets.length} dispositivi`
          ),
      },
      {
        id: 'actor',
        header: 'Origine',
        size: 140,
        cell: ({ row }) => actor(row.original),
      },
      {
        id: 'createdAt',
        header: 'Avvio',
        size: 130,
        cell: ({ row }) => <DateTime value={row.original.createdAt} />,
      },
      {
        id: 'state',
        header: 'Stato',
        cell: ({ row }) => <ActivityStatus targets={row.original.targets} />,
      },
    ],
    [],
  );
  const table = useTable<ActivitySummary>({
    columns,
    meta: setOpenId,
    enableSorting: false,
    refineCoreProps: {
      resource: 'activities',
      pagination: { pageSize: 25 },
      filters: {
        permanent: deviceId
          ? [{ field: 'deviceId', operator: 'eq', value: deviceId }]
          : [],
      },
      syncWithLocation: false,
    },
  });
  // Looked up in the current page, so the sheet follows live updates of the same activity.
  const open = table.refineCore.tableQuery.data?.data.find(
    (activity) => activity.id === openId,
  );

  return (
    <>
      <DataTable
        table={table}
        empty={
          deviceId
            ? 'Nessuna attività per questo dispositivo.'
            : 'Nessuna attività. Adozioni e applicazioni della configurazione compaiono qui.'
        }
      />
      <Sheet
        open={!!open}
        onOpenChange={(isOpen) => !isOpen && setOpenId(undefined)}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {open && (
            <>
              <SheetHeader>
                <SheetTitle>{ACTIVITY_TYPE[open.type]}</SheetTitle>
                <SheetDescription>
                  {actor(open)} · <DateTime value={open.createdAt} />
                </SheetDescription>
              </SheetHeader>
              <div className="flex flex-col gap-4 px-4 pb-4 text-sm">
                <p className="font-mono text-xs text-muted-foreground">
                  {open.id}
                </p>
                <ul className="flex flex-col divide-y">
                  {open.targets.map((target) => (
                    <li key={target.id} className="flex flex-col gap-1 py-3">
                      <Link
                        to={`/devices/${target.device.id}`}
                        className="font-medium hover:underline"
                      >
                        {target.device.name}
                      </Link>
                      <TargetStatus target={target} />
                      <span className="text-xs text-muted-foreground">
                        {target.revision === null
                          ? 'Nessuna configurazione'
                          : `Revisione ${target.revision}`}
                        {target.acceptedAt && (
                          <>
                            {' · ricevuta '}
                            <DateTime value={target.acceptedAt} />
                          </>
                        )}
                        {target.finishedAt && (
                          <>
                            {' · conclusa '}
                            <DateTime value={target.finishedAt} />
                          </>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
