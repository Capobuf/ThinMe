import { useList, useOne } from '@refinedev/core';
import { useTable } from '@refinedev/react-table';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { DataTable } from '@/components/refine-ui/data-table/data-table';
import { Status } from '@/components/status';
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
import {
  ACTIVITY_TYPE,
  PHASE,
  TARGET_STATE,
  activityOutcome,
  actor,
  isOpen,
  targetTone,
} from '@/lib/presence';
import type {
  ActivitySummary,
  TargetSummary,
} from '../../../server/src/activities/activities.types';
import type { DeviceSummary } from '../../../server/src/devices/devices.types';
import { useLiveDevices } from '../hooks/use-live-devices';
import { DateTime, StaleNotice } from './devices';

/** State of one device's command, with the phase the agent last reported and its error. */
export function TargetStatus({ target }: { target: TargetSummary }) {
  const phase = target.phase && PHASE[target.phase];
  return (
    <Status tone={targetTone(target)} detail={target.error}>
      {TARGET_STATE[target.state]}
      {phase && (isOpen(target) || target.error) && ` · ${phase}`}
    </Status>
  );
}

/** Outcome of an activity over its devices; one device shows its own state. */
export function ActivityStatus({ targets }: { targets: TargetSummary[] }) {
  if (targets.length === 1) return <TargetStatus target={targets[0]} />;
  const { label, tone, detail } = activityOutcome(targets);
  return (
    <Status tone={tone} detail={detail}>
      {label}
    </Status>
  );
}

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
        enableHiding: false,
        size: 200,
        cell: ({ row, table }) => (
          <button
            type="button"
            className="truncate font-medium underline-offset-4 hover:underline"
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
        id={deviceId ? 'device-activities' : 'activities'}
        table={table}
        empty={
          deviceId
            ? 'Nessuna attività per questo dispositivo.'
            : 'Nessuna attività. Adozioni e applicazioni della configurazione compaiono qui.'
        }
      />
      <ActivitySheet activity={open} onClose={() => setOpenId(undefined)} />
    </>
  );
}

/** Detail of one activity (UI.md §5.12): each device's outcome and, for a configuration, which one it carried. */
export function ActivitySheet({
  activity,
  onClose,
}: {
  activity?: ActivitySummary;
  onClose: () => void;
}) {
  return (
    <Sheet open={!!activity} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {activity && (
          <>
            <SheetHeader className="border-b">
              <SheetTitle>{ACTIVITY_TYPE[activity.type]}</SheetTitle>
              <SheetDescription>
                {actor(activity)} · <DateTime value={activity.createdAt} />
              </SheetDescription>
              <div className="pt-1 text-sm">
                <ActivityStatus targets={activity.targets} />
              </div>
            </SheetHeader>
            <ul className="flex flex-col divide-y px-4 text-sm">
              {activity.targets.map((target) => (
                <li key={target.id} className="flex flex-col gap-2 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <Link
                      to={`/devices/${target.device.id}`}
                      className="truncate font-medium hover:underline"
                    >
                      {target.device.name}
                    </Link>
                    <TargetStatus target={target} />
                  </div>
                  <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                    {target.acceptedAt && (
                      <>
                        <dt className="text-muted-foreground">Ricevuta</dt>
                        <dd>
                          <DateTime value={target.acceptedAt} />
                        </dd>
                      </>
                    )}
                    {target.finishedAt && (
                      <>
                        <dt className="text-muted-foreground">Conclusa</dt>
                        <dd>
                          <DateTime value={target.finishedAt} />
                        </dd>
                      </>
                    )}
                  </dl>
                  {target.revision !== null && (
                    <CarriedConfiguration
                      deviceId={target.device.id}
                      revision={target.revision}
                    />
                  )}
                </li>
              ))}
            </ul>
            <p className="px-4 pb-4 font-mono text-xs text-muted-foreground">
              {activity.id}
            </p>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/**
 * The configuration a command carried. The server keeps only its revision, so its content can be shown while
 * it is still the device's current one; a later change replaces it.
 */
function CarriedConfiguration({
  deviceId,
  revision,
}: {
  deviceId: string;
  revision: number;
}) {
  // The fleet list, already cached by Panoramica and Dispositivi.
  const device = useList<DeviceSummary>({
    resource: 'devices',
    pagination: { mode: 'off' },
  }).result.data.find((d) => d.id === deviceId);
  const current = device?.desiredRevision === revision;

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border bg-muted/30 p-3 text-xs">
      <p className="flex items-center justify-between gap-2">
        <span className="font-medium">
          Configurazione · revisione {revision}
        </span>
        {device && (
          <span className={current ? 'text-success' : 'text-muted-foreground'}>
            {current ? 'Attuale' : 'Superata'}
          </span>
        )}
      </p>
      {device &&
        (current ? (
          <>
            <p className="text-muted-foreground">
              {device.profile
                ? `Profilo ${device.profile.name}, con le personalizzazioni di gruppo e dispositivo.`
                : 'Senza profilo.'}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-1 self-start bg-background"
              asChild
            >
              <Link to={`/devices/${deviceId}?tab=configuration`}>
                Vedi la configurazione
              </Link>
            </Button>
          </>
        ) : (
          <p className="text-muted-foreground">
            Il dispositivo ha ora la revisione {device.desiredRevision}: il
            contenuto di questa non è più disponibile.
          </p>
        ))}
    </div>
  );
}
