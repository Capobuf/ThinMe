import {
  type HttpError,
  useCan,
  useCustomMutation,
  useList,
  useUpdate,
} from '@refinedev/core';
import { useTable } from '@refinedev/react-table';
import type { ColumnDef, FilterFn, SortingFn } from '@tanstack/react-table';
import {
  Building2,
  Check,
  Copy,
  FolderOpen,
  GripVertical,
  Loader2,
  MoreHorizontal,
  Plus,
  SlidersHorizontal,
  WifiOff,
} from 'lucide-react';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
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
  DataTableFilters,
  DataTableReset,
  DataTableSearch,
} from '@/components/refine-ui/data-table/data-table-toolbar';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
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
import { Switch } from '@/components/ui/switch';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Status } from '@/components/status';
import { useConfigSave } from '@/hooks/use-config';
import {
  ADOPTABLE,
  ADOPTION,
  type Adoption,
  adoption,
  CONFIG_STATE,
  PRESENCE,
  configStateKey,
  TONE_TEXT,
} from '@/lib/presence';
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

export function PresenceLabel({
  presence,
  detail,
}: {
  presence: Presence;
  detail?: ReactNode;
}) {
  const { label, tone } = PRESENCE[presence];
  return (
    <Status tone={tone} detail={detail}>
      {label}
    </Status>
  );
}

export function StaleNotice({ live }: { live: boolean }) {
  if (live) return null;
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-sm"
    >
      <WifiOff aria-hidden className="size-4 shrink-0 text-warning" />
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

// Names and addresses as people read them: case-insensitive, numbers by value (TC-2 before TC-10).
const byText: SortingFn<DeviceSummary> = (a, b, id) =>
  String(a.getValue(id)).localeCompare(String(b.getValue(id)), 'it', {
    numeric: true,
    sensitivity: 'base',
  });

const nameColumn: ColumnDef<DeviceSummary> = {
  id: 'name',
  accessorKey: 'name',
  sortingFn: byText,
  header: 'Nome',
  size: 180,
  enableHiding: false,
  cell: ({ row, table }) => {
    const device = row.original;
    const { id, name, hostname } = device;
    const actions = table.options.meta as RowActions;
    // Adopted devices only; the row menu's Sposta in… is the keyboard alternative.
    const movable = actions.canEdit && device.enrollment !== 'pending';
    return (
      <div className="flex min-w-0 items-center gap-1">
        {movable && (
          <span
            draggable
            aria-hidden
            title="Trascina su un gruppo per spostarlo"
            className="cursor-grab rounded-sm text-muted-foreground/50 transition-colors duration-fast hover:text-foreground active:cursor-grabbing"
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', name);
              // The ghost is the name, not the whole row.
              event.dataTransfer.setDragImage(
                event.currentTarget.parentElement!,
                0,
                0,
              );
              actions.drag(device);
            }}
            onDragEnd={() => actions.drag(undefined)}
          >
            <GripVertical className="size-4" />
          </span>
        )}
        {actions.canEdit && !movable && <span className="size-4 shrink-0" />}
        <div className="flex min-w-0 flex-col">
          <Link
            to={`/devices/${id}`}
            draggable={false}
            className="truncate font-medium underline-offset-4 hover:underline"
          >
            {name}
          </Link>
          {hostname && hostname !== name && (
            <span className="text-xs text-muted-foreground">{hostname}</span>
          )}
        </div>
      </div>
    );
  },
};
const presenceColumn: ColumnDef<DeviceSummary> = {
  id: 'presence',
  // Online first, then offline, then never seen.
  accessorFn: (device) => Object.keys(PRESENCE).indexOf(device.presence),
  header: 'Stato',
  size: 120,
  // The last contact on hover or focus, when the device is not connected now.
  cell: ({ row }) => {
    const { presence, lastSeenAt } = row.original;
    if (presence === 'online' || !lastSeenAt) {
      return <PresenceLabel presence={presence} />;
    }
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            className="inline-flex max-w-full rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <PresenceLabel presence={presence} />
            <span className="sr-only">
              , ultimo contatto <DateTime value={lastSeenAt} />
            </span>
          </span>
        </TooltipTrigger>
        <TooltipContent>
          Ultimo contatto <DateTime value={lastSeenAt} />
        </TooltipContent>
      </Tooltip>
    );
  },
};
const addressColumn: ColumnDef<DeviceSummary> = {
  id: 'addresses',
  accessorFn: (device) => device.addresses[0] ?? '',
  sortingFn: byText,
  header: 'IP',
  size: 120,
  // Last reported: they can be stale while the device is offline (UI.md §5.3).
  cell: ({ row }) => (
    <span className="tabular-nums">{row.original.addresses[0] ?? '—'}</span>
  ),
};
const actionsColumn: ColumnDef<DeviceSummary> = {
  id: 'actions',
  header: () => <span className="sr-only">Azioni</span>,
  size: 52,
  enableSorting: false,
  cell: ({ row, table }) => (
    <DeviceActions
      device={row.original}
      actions={table.options.meta as RowActions}
    />
  ),
};
// Sorted by lifecycle: waiting for adoption first.
const LIFECYCLE: DeviceSummary['enrollment'][] = [
  'pending',
  'registered',
  'adopting',
  'failed',
  'adopted',
  'rejected',
  'revoked',
];

/** Filters of the list, as URL parameters (comma-separated values); `enrollment` holds the adoption state. */
const FACETS = ['presence', 'enrollment', 'config', 'profile'] as const;
type Facet = (typeof FACETS)[number];

function facetValue(device: DeviceSummary, facet: Facet): string | undefined {
  switch (facet) {
    case 'presence':
      return device.presence;
    case 'enrollment':
      return adoption(device.enrollment);
    case 'config':
      return configStateKey(device);
    case 'profile':
      return device.profile?.id ?? 'none';
  }
}

type Scope = {
  groups?: Set<string>;
  q: string;
  facets: Record<Facet, string[]>;
};
const inGroupAndSearch = (device: DeviceSummary, { groups, q }: Scope) =>
  (!groups || groups.has(device.groupId)) &&
  [device.name, device.hostname ?? '', ...device.addresses].some((text) =>
    text.toLowerCase().includes(q),
  );
// The tree selection, the search box and the filters, applied to the rows.
const inScope: FilterFn<DeviceSummary> = (row, _, scope: Scope) =>
  inGroupAndSearch(row.original, scope) &&
  FACETS.every(
    (facet) =>
      scope.facets[facet].length === 0 ||
      scope.facets[facet].includes(facetValue(row.original, facet) ?? ''),
  );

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

/**
 * Dispositivi (UI.md §5.3–5.4): group tree and one list of every device, waiting for adoption included, live via
 * SSE; adoption from the row, moves from the row menu or by dragging a device onto a group.
 */
export function Devices() {
  const live = useLiveDevices();
  const { data: canEdit } = useCan({ resource: 'devices', action: 'edit' });
  const [confirming, setConfirming] = useState<Confirmation>();
  const [groupDialog, setGroupDialog] = useState<{
    action: GroupAction;
    group: GroupSummary;
  }>();
  const [moving, setMoving] = useState<DeviceSummary>();
  const [preparing, setPreparing] = useState<DeviceSummary>();
  const [dragged, setDragged] = useState<DeviceSummary>();
  // The same move as Sposta in…: preview, impact confirmation when needed, save at the previewed revision.
  const dropMove = useConfigSave('devices');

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
  const facetParams = FACETS.map((facet) => params.get(facet) ?? '').join('|');
  const scope = useMemo<Scope>(
    () => ({
      groups:
        selected &&
        (withSubgroups ? subtree(groups, selected.id) : new Set([selected.id])),
      q: search.toLowerCase(),
      facets: Object.fromEntries(
        facetParams
          .split('|')
          .map((value, index) => [
            FACETS[index],
            value.split(',').filter(Boolean),
          ]),
      ) as Scope['facets'],
    }),
    [groups, selected, withSubgroups, search, facetParams],
  );
  const filtering = !!search || FACETS.some((f) => scope.facets[f].length);
  // The box keeps its own text: the URL lags a render behind fast typing.
  const [searchText, setSearchText] = useState(search);

  const actions: RowActions = {
    canEdit: !!canEdit?.can,
    groupName: (id) => groups.find((group) => group.id === id)?.name ?? '—',
    move: setMoving,
    prepare: setPreparing,
    drag: (device) => {
      if (device) dropMove.reset();
      setDragged(device);
    },
    confirm: setConfirming,
  };

  const columns = useMemo<ColumnDef<DeviceSummary>[]>(
    () => [
      presenceColumn,
      nameColumn,
      addressColumn,
      {
        id: 'enrollment',
        accessorFn: (device) => LIFECYCLE.indexOf(device.enrollment),
        header: 'Adozione',
        size: 230,
        cell: ({ row, table }) => (
          <AdoptionCell
            device={row.original}
            canEdit={(table.options.meta as RowActions).canEdit}
          />
        ),
      },
      {
        id: 'group',
        // Sorted by group name: the columns follow the groups (filters are client-side, so nothing resets).
        accessorFn: (device) =>
          groups.find((group) => group.id === device.groupId)?.name ?? '',
        sortingFn: byText,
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
      {
        id: 'osName',
        accessorFn: (device) => device.osName ?? '',
        sortingFn: byText,
        header: 'Sistema · agent',
        size: 220,
        cell: ({ row }) =>
          `${row.original.osName ?? '—'} · ${row.original.agentVersion ?? '—'}`,
      },
      actionsColumn,
    ],
    [groups],
  );
  // The whole fleet in one response, as the server sends it.
  const devices = useTable<DeviceSummary>({
    meta: actions,
    refineCoreProps: {
      resource: 'devices',
      pagination: { mode: 'off' },
      filters: { mode: 'off' },
      sorters: { mode: 'off' },
      syncWithLocation: false,
    },
    columns,
    // Rows keep their identity across live updates: focus, a request in flight and the drag stay on their device.
    getRowId: (device) => device.id,
    initialState: { columnVisibility: { osName: false } },
    state: { globalFilter: scope },
    globalFilterFn: inScope,
    getColumnCanGlobalFilter: () => true,
  });
  const fleet = devices.refineCore.tableQuery.data?.data ?? [];
  // Per group, the devices the list shows.
  const counts = new Map<string, number>();
  for (const device of fleet) {
    counts.set(device.groupId, (counts.get(device.groupId) ?? 0) + 1);
  }
  // Options and counts within the group and the search; a value set in the URL stays listed, to remove it.
  const scoped = fleet.filter((device) => inGroupAndSearch(device, scope));
  const profiles = new Map(
    fleet.map((d) => [d.profile?.id ?? 'none', d.profile?.name]),
  );
  const LABELS: Record<Facet, (value: string) => string | undefined> = {
    presence: (v) => PRESENCE[v as Presence]?.label,
    enrollment: (v) => ADOPTION[v as Adoption]?.label,
    config: (v) => CONFIG_STATE[v as keyof typeof CONFIG_STATE]?.label,
    profile: (v) => (v === 'none' ? 'Senza profilo' : profiles.get(v)),
  };
  const ORDER: Record<Facet, string[]> = {
    presence: Object.keys(PRESENCE),
    enrollment: Object.keys(ADOPTION),
    config: Object.keys(CONFIG_STATE),
    profile: [...profiles.keys()].sort((a, b) =>
      (LABELS.profile(a) ?? '').localeCompare(LABELS.profile(b) ?? ''),
    ),
  };
  const options = (facet: Facet) =>
    ORDER[facet]
      .map((value) => ({
        value,
        label: LABELS[facet](value) ?? value,
        count: scoped.filter((d) => facetValue(d, facet) === value).length,
      }))
      .filter((o) => o.count > 0 || scope.facets[facet].includes(o.value));
  const FACET_TITLES: Record<Facet, string> = {
    presence: 'Stato',
    enrollment: 'Adozione',
    config: 'Configurazione',
    profile: 'Profilo',
  };

  // The former Richieste tab: the same list, filtered on the devices waiting for adoption.
  if (params.get('tab') === 'requests') {
    const next = new URLSearchParams(params);
    next.delete('tab');
    next.set('enrollment', 'pending');
    return <Navigate replace to={`/devices?${next}`} />;
  }

  return (
    <ListView>
      <ListViewHeader
        title="Dispositivi"
        actions={canEdit?.can && <AddDevice />}
      />
      <StaleNotice live={live} />
      <div className="grid items-start gap-4 md:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="rounded-xl border bg-card p-2 shadow-xs md:sticky md:top-18 md:max-h-[calc(100svh-6rem)] md:overflow-y-auto">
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
            <div className="flex flex-col gap-2 p-1">
              <Skeleton className="h-8" />
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-6 w-2/3" />
            </div>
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
              drop={
                dragged && {
                  from: dragged.groupId,
                  onDrop: (groupId) =>
                    void dropMove.save(
                      { groupId },
                      `devices/${dragged.id}/configuration`,
                    ),
                }
              }
            />
          )}
        </aside>
        <div className="flex min-w-0 flex-col gap-4">
          {selected && (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <div className="min-w-0">
                {selected.parentId && (
                  <p className="truncate text-xs text-muted-foreground">
                    {groupPath(groups, selected.parentId)}
                  </p>
                )}
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  {selected === root ? (
                    <Building2 aria-hidden className="size-4 text-primary" />
                  ) : (
                    <FolderOpen aria-hidden className="size-4 text-primary" />
                  )}
                  <span className="truncate">{selected.name}</span>
                </h2>
                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <SlidersHorizontal aria-hidden className="size-3.5" />
                  {policySummary(selected)}
                </p>
              </div>
              <div className="flex items-center gap-4 text-sm">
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
                    <SlidersHorizontal aria-hidden />
                    Configura gruppo
                  </Button>
                )}
              </div>
            </div>
          )}
          {dropMove.error && (
            <p
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              Spostamento non riuscito: {dropMove.error.message}
            </p>
          )}
          <DataTable
            id="devices"
            table={devices}
            paginated={false}
            toolbar={
              <>
                <DataTableSearch
                  aria-label="Cerca dispositivi"
                  placeholder="Nome, hostname o IP"
                  value={searchText}
                  onChange={(event) => {
                    setSearchText(event.target.value);
                    setParam('q', event.target.value || undefined);
                  }}
                />
                <DataTableFilters
                  filters={FACETS.map((facet) => ({
                    id: facet,
                    title: FACET_TITLES[facet],
                    options: options(facet),
                    selected: scope.facets[facet],
                  }))}
                  onChange={(facet, values) =>
                    setParam(facet, values.join(',') || undefined)
                  }
                />
                {filtering && (
                  <DataTableReset
                    onClick={() => {
                      const next = new URLSearchParams(window.location.search);
                      for (const key of ['q', ...FACETS]) next.delete(key);
                      setParams(next, { replace: true });
                      setSearchText('');
                    }}
                  />
                )}
              </>
            }
            empty={
              filtering
                ? 'Nessun dispositivo corrisponde alla ricerca o ai filtri.'
                : selected && selected !== root
                  ? 'Nessun dispositivo in questo gruppo.'
                  : 'Nessun dispositivo. Per aggiungerne uno esegui su Ubuntu il comando di Aggiungi dispositivo.'
            }
          />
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
      {dropMove.dialog}
      {preparing && (
        <AdoptDialog
          device={preparing}
          groups={groups}
          onClose={() => setPreparing(undefined)}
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
  prepare: (device: DeviceSummary) => void;
  drag: (device?: DeviceSummary) => void;
  confirm: (confirmation: Confirmation) => void;
};

/**
 * Adozione (#96): the adoption state with, below it, the configuration state; a device waiting for adoption has
 * its Adotta here. Taking it in charge changes nothing on the device: no profile, no preparation, no command.
 * Success only from the server's answer, then the list (SSE) shows the new state.
 */
function AdoptionCell({
  device,
  canEdit,
}: {
  device: DeviceSummary;
  canEdit: boolean;
}) {
  const { mutate, mutation } = useUpdate<DeviceSummary, HttpError>();
  // Sent, or answered and not yet back in the list: no second request.
  const sending =
    device.enrollment === 'pending' &&
    (mutation.isPending || mutation.isSuccess);
  const config = configStateKey(device);
  const { label, tone } = ADOPTION[adoption(device.enrollment)];
  return (
    <div className="flex items-center justify-between gap-2">
      {/* Keyed by state: each real change fades in once, nothing moves in between. */}
      <span
        key={sending ? 'sending' : `${device.enrollment}-${config}`}
        className="min-w-0 animate-in duration-normal ease-enter fade-in"
      >
        {sending ? (
          <span className="flex items-center gap-2 text-primary">
            <Loader2 aria-hidden className="-ml-0.5 size-3 animate-spin" />
            In adozione
          </span>
        ) : (
          <Status
            tone={tone}
            detail={
              mutation.isError ? (
                <span role="alert" className="text-destructive">
                  {mutation.error.message}
                </span>
              ) : (
                config && (
                  <span className={TONE_TEXT[CONFIG_STATE[config].tone]}>
                    <span className="sr-only">Configurazione: </span>
                    {CONFIG_STATE[config].label}
                  </span>
                )
              )
            }
          >
            {label}
          </Status>
        )}
      </span>
      {canEdit && device.enrollment === 'pending' && !sending && (
        <Button
          size="xs"
          aria-label={`${mutation.isError ? 'Riprova adozione di' : 'Adotta'} ${device.name}`}
          onClick={() =>
            mutate({
              resource: 'devices',
              id: device.id,
              values: { enrollment: 'registered' },
              successNotification: false,
              errorNotification: false,
            })
          }
        >
          {mutation.isError ? 'Riprova' : 'Adotta'}
        </Button>
      )}
    </div>
  );
}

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
          size="icon-sm"
          aria-label={`Azioni per ${device.name}`}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {device.enrollment === 'pending' ? (
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => actions.confirm({ device, enrollment: 'rejected' })}
          >
            Rifiuta
          </DropdownMenuItem>
        ) : (
          <>
            {/* Only with an effective profile; the dialog shows what else is missing. */}
            {ADOPTABLE.includes(device.enrollment) && device.profile && (
              <DropdownMenuItem onSelect={() => actions.prepare(device)}>
                Configura postazione
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => actions.move(device)}>
              Sposta in…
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
              può usare sudo ed esegui il comando. Il dispositivo compare nella
              lista come In attesa di adozione: nulla viene cancellato finché
              non configuri la postazione.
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
