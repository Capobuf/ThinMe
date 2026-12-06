import {
  type HttpError,
  useCan,
  useCustomMutation,
  useList,
  useUpdate,
} from '@refinedev/core';
import { useTable } from '@refinedev/react-table';
import type { ColumnDef, FilterFn, Row } from '@tanstack/react-table';
import { Check, Copy, MoreHorizontal, Plus, Search } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AdoptDialog } from '@/components/adopt-dialog';
import {
  ConfigureGroupDialog,
  DeleteGroupDialog,
  GroupNameDialog,
  MoveDialog,
} from '@/components/group-dialogs';
import { type GroupAction, GroupTree } from '@/components/groups';
import { groupPath, subtree } from '@/lib/groups';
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
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ADOPTABLE, ENROLLMENT, PRESENCE, configState } from '@/lib/presence';
import { cn } from '@/lib/utils';
import type { GroupSummary } from '../../../server/src/config/config.types';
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
  size: 140,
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
  size: 130,
  // Last contact below, when the device is not connected now.
  cell: ({ row }) => {
    const { presence, lastSeenAt } = row.original;
    return (
      <div className="flex flex-col">
        <PresenceLabel presence={presence} />
        {presence !== 'online' && lastSeenAt && (
          <span className="text-xs text-muted-foreground">
            <DateTime value={lastSeenAt} />
          </span>
        )}
      </div>
    );
  },
};
const addressColumn: ColumnDef<DeviceSummary> = {
  id: 'addresses',
  header: 'IP',
  size: 110,
  // Last reported: they can be stale while the device is offline (UI.md §5.3).
  cell: ({ row }) => row.original.addresses[0] ?? '—',
};
const actionsColumn: ColumnDef<DeviceSummary> = {
  id: 'actions',
  header: () => <span className="sr-only">Azioni</span>,
  size: 48,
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

type Scope = { groups?: Set<string>; q: string };
// The tree selection and the search box, applied to the rows of the Dispositivi tab.
const inScope: FilterFn<DeviceSummary> = (row, _, { groups, q }: Scope) => {
  const { groupId, name, hostname, addresses } = row.original;
  return (
    (!groups || groups.has(groupId)) &&
    [name, hostname ?? '', ...addresses].some((text) =>
      text.toLowerCase().includes(q),
    )
  );
};

function policySummary(group: GroupSummary): string {
  const overrides = Object.keys(group.overrides).length;
  return (
    (group.profile
      ? `Profilo ${group.profile.name}, ${group.policyMode === 'ASSIGN' ? 'assegnato a questo gruppo' : 'ereditato'}`
      : group.policyMode === 'NONE' && group.parentId
        ? 'Senza profilo: ereditarietà interrotta'
        : 'Senza profilo') +
    (overrides === 0
      ? ''
      : overrides === 1
        ? ' · 1 campo personalizzato'
        : ` · ${overrides} campi personalizzati`)
  );
}

/** Dispositivi (UI.md §5.3–5.4): group tree, devices and pending enrollment requests, live via SSE. */
export function Devices() {
  const live = useLiveDevices();
  const { data: canEdit } = useCan({ resource: 'devices', action: 'edit' });
  const [confirming, setConfirming] = useState<Confirmation>();
  const [groupDialog, setGroupDialog] = useState<{
    action: GroupAction;
    group: GroupSummary;
  }>();
  const [moving, setMoving] = useState<DeviceSummary>();
  const [adopting, setAdopting] = useState<DeviceSummary>();
  const { mutate: update } = useUpdate<DeviceSummary>();

  // Selected group, subgroups and search live in the URL: back from a device keeps them.
  const [params, setParams] = useSearchParams();
  const setParam = (key: string, value?: string) => {
    // From the address bar, not the last render: two quick changes must not undo each other.
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const groupsQuery = useList<GroupSummary>({
    resource: 'groups',
    pagination: { mode: 'off' },
  });
  const groups = groupsQuery.result.data;
  const root = groups.find((group) => group.parentId === null);
  const selected = groups.find((g) => g.id === params.get('group')) ?? root;
  const withSubgroups = params.get('sub') !== '0';
  const search = params.get('q') ?? '';
  const scope = useMemo<Scope>(
    () => ({
      groups:
        selected &&
        (withSubgroups ? subtree(groups, selected.id) : new Set([selected.id])),
      q: search.toLowerCase(),
    }),
    [groups, selected, withSubgroups, search],
  );

  const actions: RowActions = {
    canEdit: !!canEdit?.can,
    groupName: (id) => groups.find((group) => group.id === id)?.name ?? '—',
    move: setMoving,
    adopt: setAdopting,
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
        size: 150,
        // Adopted: the configuration state below (UI.md §6.2), a separate domain from the lifecycle.
        cell: ({ row }) => {
          const device = row.original;
          if (device.enrollment === 'revoked') {
            return <Badge variant="outline">{ENROLLMENT.revoked}</Badge>;
          }
          return (
            <div className="flex flex-col">
              <span
                className={cn(
                  device.enrollment === 'failed' && 'text-destructive',
                )}
              >
                {ENROLLMENT[device.enrollment]}
              </span>
              {device.enrollment === 'adopted' && (
                <span className="text-xs text-muted-foreground">
                  <span className="sr-only">Configurazione: </span>
                  {configState(device)}
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: 'group',
        header: 'Gruppo e profilo',
        cell: ({ row, table }) => (
          <div className="flex flex-col">
            <span className="truncate">
              {(table.options.meta as RowActions).groupName(
                row.original.groupId,
              )}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {row.original.profile?.name ?? 'Senza profilo'}
            </span>
          </div>
        ),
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
    state: { globalFilter: scope },
    globalFilterFn: inScope,
    getColumnCanGlobalFilter: () => true,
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
  // Per group, the devices the Dispositivi tab lists.
  const counts = new Map<string, number>();
  for (const device of devices.refineCore.tableQuery.data?.data ?? []) {
    if (device.enrollment !== 'pending') {
      counts.set(device.groupId, (counts.get(device.groupId) ?? 0) + 1);
    }
  }

  return (
    <ListView>
      <ListViewHeader
        title="Dispositivi"
        actions={canEdit?.can && <AddDevice />}
      />
      <StaleNotice live={live} />
      <div className="grid items-start gap-4 md:grid-cols-[14rem_minmax(0,1fr)]">
        <aside className="rounded-xl border bg-card p-2 shadow-xs">
          {groupsQuery.query.isError ? (
            <div role="alert" className="p-2 text-sm">
              <p className="text-destructive">
                {groupsQuery.query.error.message}
              </p>
              <Button
                variant="outline"
                className="mt-3"
                onClick={() => void groupsQuery.query.refetch()}
              >
                Riprova
              </Button>
            </div>
          ) : !selected ? (
            <Skeleton className="h-24" />
          ) : (
            <GroupTree
              groups={groups}
              counts={counts}
              selected={selected.id}
              onSelect={(id) =>
                setParam('group', id === root?.id ? undefined : id)
              }
              onAction={
                canEdit?.can
                  ? (action, group) => setGroupDialog({ action, group })
                  : undefined
              }
            />
          )}
        </aside>
        <div className="flex min-w-0 flex-col gap-4">
          {selected && (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-sm">
              <div>
                <p className="font-medium">{groupPath(groups, selected.id)}</p>
                <p className="text-muted-foreground">
                  {policySummary(selected)}
                </p>
              </div>
              <div className="flex items-center gap-4">
                {groups.some((group) => group.parentId === selected.id) && (
                  <label className="flex items-center gap-2">
                    <Switch
                      checked={withSubgroups}
                      onCheckedChange={(on) =>
                        setParam('sub', on ? undefined : '0')
                      }
                    />
                    Includi sottogruppi
                  </label>
                )}
                {canEdit?.can && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      setGroupDialog({ action: 'configure', group: selected })
                    }
                  >
                    Configura gruppo
                  </Button>
                )}
              </div>
            </div>
          )}
          <Tabs defaultValue="devices">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TabsList>
                <TabsTrigger value="devices">Dispositivi</TabsTrigger>
                <TabsTrigger value="requests">
                  Richieste{pending > 0 && ` (${pending})`}
                </TabsTrigger>
              </TabsList>
              <div className="relative w-64">
                <Search
                  aria-hidden
                  className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="search"
                  aria-label="Cerca dispositivi"
                  placeholder="Nome, hostname o IP"
                  className="pl-8"
                  defaultValue={search}
                  onChange={(event) =>
                    setParam('q', event.target.value || undefined)
                  }
                />
              </div>
            </div>
            <TabsContent value="devices">
              <DataTable
                table={devices}
                paginated={false}
                empty={
                  search
                    ? 'Nessun dispositivo corrisponde alla ricerca.'
                    : selected && selected !== root
                      ? 'Nessun dispositivo in questo gruppo.'
                      : 'Nessun dispositivo. Le richieste approvate compaiono qui.'
                }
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
        </div>
      </div>
      <ConfirmDialog
        confirmation={confirming}
        onClose={() => setConfirming(undefined)}
      />
      {groupDialog?.action === 'create' && (
        <GroupNameDialog
          parent={groupDialog.group}
          onClose={() => setGroupDialog(undefined)}
        />
      )}
      {groupDialog?.action === 'rename' && (
        <GroupNameDialog
          group={groupDialog.group}
          onClose={() => setGroupDialog(undefined)}
        />
      )}
      {groupDialog?.action === 'move' && (
        <MoveDialog
          name={groupDialog.group.name}
          path={`groups/${groupDialog.group.id}`}
          field="parentId"
          current={groupDialog.group.parentId!}
          exclude={subtree(groups, groupDialog.group.id)}
          groups={groups}
          onClose={() => setGroupDialog(undefined)}
        />
      )}
      {groupDialog?.action === 'configure' && (
        <ConfigureGroupDialog
          group={groupDialog.group}
          onClose={() => setGroupDialog(undefined)}
        />
      )}
      {groupDialog?.action === 'delete' && (
        <DeleteGroupDialog
          group={groupDialog.group}
          onClose={() => setGroupDialog(undefined)}
        />
      )}
      {moving && (
        <MoveDialog
          name={moving.name}
          path={`devices/${moving.id}/configuration`}
          field="groupId"
          current={moving.groupId}
          groups={groups}
          onClose={() => setMoving(undefined)}
        />
      )}
      {adopting && (
        <AdoptDialog
          device={adopting}
          groups={groups}
          onClose={() => setAdopting(undefined)}
        />
      )}
    </ListView>
  );
}

type Confirmation = {
  device: DeviceSummary;
  enrollment: 'rejected' | 'revoked';
};
type RowActions = {
  canEdit: boolean;
  groupName: (id: string) => string;
  move: (device: DeviceSummary) => void;
  adopt: (device: DeviceSummary) => void;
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
  if (!actions.canEdit) return null;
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
          <>
            {ADOPTABLE.includes(device.enrollment) && (
              <DropdownMenuItem onSelect={() => actions.adopt(device)}>
                Adotta
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => actions.move(device)}>
              Sposta
            </DropdownMenuItem>
            {device.enrollment !== 'revoked' && (
              <DropdownMenuItem
                variant="destructive"
                onSelect={() =>
                  actions.confirm({ device, enrollment: 'revoked' })
                }
              >
                Revoca
              </DropdownMenuItem>
            )}
          </>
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
      'Il dispositivo viene disconnesso e non potrà più collegarsi. Sul dispositivo non viene cancellato nulla, né account né configurazione: per gestirlo di nuovo elimina /var/lib/thinme/credentials.json, esegui di nuovo il comando di installazione e approva la nuova richiesta.',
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
