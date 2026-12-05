import {
  type HttpError,
  useCan,
  useCustomMutation,
  useUpdate,
} from '@refinedev/core';
import { useTable } from '@refinedev/react-table';
import type { ColumnDef, Row } from '@tanstack/react-table';
import { Check, Copy, MoreHorizontal, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { DataTable } from '@/components/refine-ui/data-table/data-table';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ENROLLMENT, PRESENCE } from '@/lib/presence';
import { cn } from '@/lib/utils';
import type {
  DeviceSummary,
  EnrollmentCommand,
  Presence,
} from '../../../server/src/devices/devices.types';
import { useLiveDevices } from '../hooks/use-live-devices';

const dateTime = new Intl.DateTimeFormat('it-IT', {
  dateStyle: 'short',
  timeStyle: 'short',
});

export function DateTime({ value }: { value: string }) {
  return <time dateTime={value}>{dateTime.format(new Date(value))}</time>;
}

export function PresenceLabel({ presence }: { presence: Presence }) {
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

/** Online means connected now; otherwise the last time it was, if ever. */
export function LastSeen({ device }: { device: DeviceSummary }) {
  if (device.presence === 'online') return 'Adesso';
  return device.lastSeenAt ? <DateTime value={device.lastSeenAt} /> : '—';
}

const nameColumn: ColumnDef<DeviceSummary> = {
  id: 'name',
  header: 'Nome',
  cell: ({ row }) => {
    const { id, name, hostname } = row.original;
    return (
      <div className="flex flex-col">
        <Link to={`/devices/${id}`} className="font-medium hover:underline">
          {name}
        </Link>
        {hostname && hostname !== name && (
          <span className="text-xs text-muted-foreground">{hostname}</span>
        )}
      </div>
    );
  },
};
const presenceColumn: ColumnDef<DeviceSummary> = {
  id: 'presence',
  header: 'Stato',
  cell: ({ row }) => <PresenceLabel presence={row.original.presence} />,
};
const addressColumn: ColumnDef<DeviceSummary> = {
  id: 'addresses',
  header: 'IP',
  // Last reported: they can be stale while the device is offline (UI.md §5.3).
  cell: ({ row }) => row.original.addresses[0] ?? '—',
};
const actionsColumn: ColumnDef<DeviceSummary> = {
  id: 'actions',
  header: () => <span className="sr-only">Azioni</span>,
  size: 56,
  cell: ({ row, table }) => (
    <DeviceActions
      device={row.original}
      actions={table.options.meta as RowActions}
    />
  ),
};
// The two tabs share one request; each keeps its own rows with a client-side filter on this column.
const isPending = (row: Row<DeviceSummary>, _: string, pending: boolean) =>
  (row.original.enrollment === 'pending') === pending;

/** Dispositivi (UI.md §5.3–5.4): devices and pending enrollment requests, live via SSE. */
export function Devices() {
  const live = useLiveDevices();
  const { data: canEdit } = useCan({ resource: 'devices', action: 'edit' });
  const [confirming, setConfirming] = useState<Confirmation>();
  const { mutate: update } = useUpdate<DeviceSummary>();
  const actions: RowActions = {
    canEdit: !!canEdit?.can,
    approve: (device) =>
      update({
        resource: 'devices',
        id: device.id,
        values: { enrollment: 'registered' },
        successNotification: {
          type: 'success',
          message: `${device.name} approvato`,
          description:
            'Resta in attesa di adozione: sul dispositivo non è cambiato nulla.',
        },
      }),
    confirm: setConfirming,
  };

  const deviceColumns = useMemo<ColumnDef<DeviceSummary>[]>(
    () => [
      nameColumn,
      presenceColumn,
      addressColumn,
      {
        id: 'enrollment',
        accessorKey: 'enrollment',
        filterFn: isPending,
        header: 'Adozione',
        cell: ({ row }) =>
          row.original.enrollment === 'revoked' ? (
            <Badge variant="outline">{ENROLLMENT.revoked}</Badge>
          ) : (
            ENROLLMENT[row.original.enrollment]
          ),
      },
      {
        id: 'lastSeenAt',
        header: 'Ultimo contatto',
        cell: ({ row }) => <LastSeen device={row.original} />,
      },
      {
        id: 'agentVersion',
        header: 'Versione agent',
        cell: ({ row }) => row.original.agentVersion ?? '—',
      },
      actionsColumn,
    ],
    [],
  );
  const requestColumns = useMemo<ColumnDef<DeviceSummary>[]>(
    () => [
      nameColumn,
      presenceColumn,
      addressColumn,
      {
        id: 'osName',
        header: 'Sistema · agent',
        size: 240,
        cell: ({ row }) =>
          `${row.original.osName ?? '—'} · ${row.original.agentVersion ?? '—'}`,
      },
      {
        id: 'id',
        header: 'Identificativo',
        size: 300,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.id}</span>
        ),
      },
      {
        id: 'createdAt',
        header: 'Richiesta',
        cell: ({ row }) => <DateTime value={row.original.createdAt} />,
      },
      { id: 'enrollment', accessorKey: 'enrollment', filterFn: isPending },
      actionsColumn,
    ],
    [],
  );
  // The whole fleet in one response, as the server sends it.
  const tableProps = {
    meta: actions,
    enableSorting: false,
    refineCoreProps: {
      resource: 'devices',
      pagination: { mode: 'off' },
      filters: { mode: 'off' },
      syncWithLocation: false,
    },
  } as const;
  const devices = useTable<DeviceSummary>({
    ...tableProps,
    columns: deviceColumns,
    initialState: { columnFilters: [{ id: 'enrollment', value: false }] },
  });
  const requests = useTable<DeviceSummary>({
    ...tableProps,
    columns: requestColumns,
    initialState: {
      columnFilters: [{ id: 'enrollment', value: true }],
      columnVisibility: { enrollment: false },
    },
  });
  const pending = requests.reactTable.getFilteredRowModel().rows.length;

  return (
    <ListView>
      <ListViewHeader
        title="Dispositivi"
        actions={canEdit?.can && <AddDevice />}
      />
      <StaleNotice live={live} />
      <Tabs defaultValue="devices">
        <TabsList>
          <TabsTrigger value="devices">Dispositivi</TabsTrigger>
          <TabsTrigger value="requests">
            Richieste{pending > 0 && ` (${pending})`}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="devices">
          <DataTable
            table={devices}
            paginated={false}
            empty="Nessun dispositivo. Le richieste approvate compaiono qui."
          />
        </TabsContent>
        <TabsContent value="requests">
          <DataTable
            table={requests}
            paginated={false}
            empty="Nessuna richiesta in attesa. Per aggiungere un dispositivo esegui su Ubuntu il comando di Aggiungi dispositivo."
          />
        </TabsContent>
      </Tabs>
      <ConfirmDialog
        confirmation={confirming}
        onClose={() => setConfirming(undefined)}
      />
    </ListView>
  );
}

type Confirmation = {
  device: DeviceSummary;
  enrollment: 'rejected' | 'revoked';
};
type RowActions = {
  canEdit: boolean;
  approve: (device: DeviceSummary) => void;
  confirm: (confirmation: Confirmation) => void;
};

function DeviceActions({
  device,
  actions,
}: {
  device: DeviceSummary;
  actions: RowActions;
}) {
  if (!actions.canEdit || device.enrollment === 'revoked') return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Azioni per ${device.name}`}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {device.enrollment === 'pending' ? (
          <>
            <DropdownMenuItem onSelect={() => actions.approve(device)}>
              Approva registrazione
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() =>
                actions.confirm({ device, enrollment: 'rejected' })
              }
            >
              Rifiuta
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => actions.confirm({ device, enrollment: 'revoked' })}
          >
            Revoca
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const CONFIRMATIONS = {
  rejected: {
    title: (name: string) => `Rifiutare la richiesta di ${name}?`,
    description:
      'Il dispositivo viene disconnesso e questa installazione non potrà più collegarsi. Sul dispositivo non viene cancellato nulla.',
    action: 'Rifiuta',
    done: 'Richiesta rifiutata',
  },
  revoked: {
    title: (name: string) => `Revocare ${name}?`,
    description:
      'Il dispositivo viene disconnesso e non potrà più collegarsi. Sul dispositivo non viene cancellato nulla: per gestirlo di nuovo elimina /var/lib/thinme/credentials.json, esegui di nuovo il comando di installazione e approva la nuova richiesta.',
    action: 'Revoca',
    done: 'Dispositivo revocato',
  },
};

function ConfirmDialog({
  confirmation,
  onClose,
}: {
  confirmation?: Confirmation;
  onClose: () => void;
}) {
  const { mutate, mutation } = useUpdate<DeviceSummary>();
  const close = () => {
    mutation.reset();
    onClose();
  };
  const text = confirmation && CONFIRMATIONS[confirmation.enrollment];

  return (
    <Dialog open={!!confirmation} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{text?.title(confirmation!.device.name)}</DialogTitle>
          <DialogDescription>{text?.description}</DialogDescription>
        </DialogHeader>
        {mutation.error && (
          <p role="alert" className="text-sm text-destructive">
            {mutation.error.message}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            Annulla
          </Button>
          <Button
            variant="destructive"
            disabled={mutation.isPending}
            onClick={() =>
              mutate(
                {
                  resource: 'devices',
                  id: confirmation!.device.id,
                  values: { enrollment: confirmation!.enrollment },
                  successNotification: {
                    type: 'success',
                    message: text!.done,
                    description: confirmation!.device.name,
                  },
                  errorNotification: false,
                },
                { onSuccess: close },
              )
            }
          >
            {text?.action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Every opening creates a new token; earlier ones stay valid until they expire. */
function AddDevice() {
  const { mutate, mutation } = useCustomMutation<EnrollmentCommand>();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const commandRef = useRef<HTMLTextAreaElement>(null);
  const create = () =>
    mutate({
      url: '/api/enrollment-tokens',
      method: 'post',
      values: {},
      successNotification: false,
      errorNotification: false,
    });
  const show = () => {
    mutation.reset();
    setCopied(false);
    setOpen(true);
    create();
  };
  const result = mutation.data?.data;
  const error = mutation.error as HttpError | null;

  const copy = async () => {
    commandRef.current?.select();
    // The Clipboard API exists only in secure contexts; a console on plain HTTP copies the selection.
    if (navigator.clipboard)
      await navigator.clipboard.writeText(result!.command);
    else document.execCommand('copy');
    setCopied(true);
  };

  return (
    <>
      <Button onClick={show}>
        <Plus aria-hidden />
        Aggiungi dispositivo
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Aggiungi dispositivo</DialogTitle>
            <DialogDescription>
              Su Ubuntu Desktop 26.04 LTS apri un terminale con un account che
              può usare sudo ed esegui il comando. La richiesta compare in
              Richieste: nulla viene cancellato dal dispositivo finché non lo
              adotti.
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <div
              role="alert"
              className="flex flex-col items-start gap-3 text-sm"
            >
              <p className="text-destructive">{error.message}</p>
              <Button variant="outline" onClick={create}>
                Riprova
              </Button>
            </div>
          ) : !result ? (
            <Skeleton className="h-24" />
          ) : (
            <div className="flex flex-col gap-3">
              <textarea
                ref={commandRef}
                readOnly
                aria-label="Comando di installazione"
                rows={4}
                value={result.command}
                onFocus={(event) => event.target.select()}
                className="w-full resize-none rounded-md border bg-muted px-3 py-2 font-mono text-xs break-all"
              />
              <div className="flex items-center justify-between gap-4 text-sm text-muted-foreground">
                <span>
                  Valido fino al <DateTime value={result.expiresAt} />, anche
                  per più dispositivi.
                </span>
                <Button variant="outline" onClick={() => void copy()}>
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                  {copied ? 'Copiato' : 'Copia'}
                </Button>
              </div>
              {result.managerUrl.startsWith('http:') && (
                <p className="text-sm text-muted-foreground">
                  Il server è in HTTP ({result.managerUrl}): il traffico,
                  compreso questo comando, non è cifrato. Usalo solo su una rete
                  fidata.
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Chiudi
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
