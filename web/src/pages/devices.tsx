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
import { BulkActionsDialog } from '@/components/bulk-actions';
import {
  ConfigureGroupDialog,
  DeleteGroupDialog,
  FormDialog,
  GroupNameDialog,
  MoveDialog,
} from '@/components/group-dialogs';
import { type GroupAction, GroupTree } from '@/components/groups';
import { groupPath, subtree } from '@/lib/groups';
import { DataTable } from '@/components/refine-ui/data-table/data-table';
import { FormField } from '@/components/form-field';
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
import { Checkbox } from '@/components/ui/checkbox';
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Status } from '@/components/status';
import { useConfigSave } from '@/hooks/use-config';
import { cn } from '@/lib/utils';
import {
  ADOPTABLE,
  ADOPTION,
  type Adoption,
  adoption,
  agentStatus,
  CONFIG_STATE,
  PRESENCE,
  configStateKey,
  TONE_TEXT,
} from '@/lib/presence';
import type { GroupSummary } from '../../../server/src/config/config.types';
import {
  type DeviceSummary,
  EDITABLE,
  type EnrollmentCommand,
  type Presence,
  REMOVABLE,
} from '../../../server/src/devices/devices.types';
import { useAgentPackage } from '../hooks/use-agent-package';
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

/** Azioni massive (#64): only the rows the list shows; a device waiting for adoption is adopted from its row. */
const selectColumn: ColumnDef<DeviceSummary> = {
  id: 'select',
  size: 40,
  enableSorting: false,
  enableHiding: false,
  header: ({ table }) => {
    const rows = table.getRowModel().rows.filter((row) => row.getCanSelect());
    const selected = rows.filter((row) => row.getIsSelected()).length;
    return (
      <Checkbox
        aria-label="Seleziona tutti i dispositivi elencati"
        disabled={rows.length === 0}
        checked={
          selected > 0 && selected === rows.length
            ? true
            : selected > 0 && 'indeterminate'
        }
        onCheckedChange={(on) =>
          table.setRowSelection(
            on === true
              ? Object.fromEntries(rows.map((row) => [row.id, true]))
              : {},
          )
        }
      />
    );
  },
  cell: ({ row }) =>
    row.getCanSelect() && (
      <Checkbox
        aria-label={`Seleziona ${row.original.name}`}
        checked={row.getIsSelected()}
        onCheckedChange={(on) => row.toggleSelected(on === true)}
      />
    ),
};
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
    // As the row menu's Sposta in…, its keyboard alternative.
    const movable = actions.canEdit && EDITABLE.includes(device.enrollment);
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
  'removed',
];

/** Filters of the list, as URL parameters (comma-separated values); `enrollment` holds the adoption state. */
const FACETS = ['presence', 'enrollment', 'config', 'profile'] as const;
type Facet = (typeof FACETS)[number];

function facetValue(device: DeviceSummary, facet: Facet): string | undefined {
  switch (facet) {
    case 'presence':
      return device.presence;
    case 'enrollment':
      // A new installation waiting in this row is a request to handle, like a pending one.
      return device.replacement ? 'pending' : adoption(device.enrollment);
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
  [device, ...(device.replacement ? [device.replacement] : [])]
    .flatMap((d) => [d.name, d.hostname ?? '', ...d.addresses])
    .some((text) => text.toLowerCase().includes(q));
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
  const { data: canPower } = useCan({ resource: 'devices', action: 'power' });
  const canSelect = !!canEdit?.can || !!canPower?.can;
  const available = useAgentPackage();
  const [bulk, setBulk] = useState(false);
  const [confirming, setConfirming] = useState<Confirmation>();
  const [groupDialog, setGroupDialog] = useState<{
    action: GroupAction;
    group: GroupSummary;
  }>();
  const [moving, setMoving] = useState<DeviceSummary>();
  const [renaming, setRenaming] = useState<DeviceSummary>();
  const [preparing, setPreparing] = useState<DeviceSummary>();
  const [reassociating, setReassociating] = useState<Reassociation>();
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
    rename: setRenaming,
    prepare: setPreparing,
    drag: (device) => {
      if (device) dropMove.reset();
      setDragged(device);
    },
    confirm: setConfirming,
    reassociate: setReassociating,
  };

  const columns = useMemo<ColumnDef<DeviceSummary>[]>(
    () => [
      ...(canSelect ? [selectColumn] : []),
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
            actions={table.options.meta as RowActions}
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
        cell: ({ row }) => {
          // Only what needs attention: an updated agent shows just its version.
          const agent = agentStatus(row.original, available);
          return (
            <div className="flex min-w-0 flex-col">
              <span className="truncate">
                {`${row.original.osName ?? '—'} · ${row.original.agentVersion ?? '—'}`}
              </span>
              {agent && agent.tone !== 'success' && (
                <span
                  className={cn(
                    'truncate text-xs text-muted-foreground',
                    TONE_TEXT[agent.tone],
                  )}
                >
                  {agent.label}
                </span>
              )}
            </div>
          );
        },
      },
      actionsColumn,
    ],
    [groups, canSelect, available],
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
    enableRowSelection: (row) => row.original.enrollment !== 'pending',
    // First, whatever order the columns menu saved.
    initialState: {
      columnVisibility: { osName: false },
      columnPinning: { left: ['select'] },
    },
    state: { globalFilter: scope },
    globalFilterFn: inScope,
    getColumnCanGlobalFilter: () => true,
  });
  const fleet = devices.refineCore.tableQuery.data?.data ?? [];
  // Selected and listed now: a selection hidden by the group, search or filters is never acted on.
  const chosen = devices.reactTable
    .getFilteredSelectedRowModel()
    .rows.map((row) => row.original);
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
                {chosen.length > 0 && (
                  <div className="ml-auto flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground tabular-nums">
                      {chosen.length === 1
                        ? '1 selezionato'
                        : `${chosen.length} selezionati`}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => devices.reactTable.resetRowSelection()}
                    >
                      Deseleziona
                    </Button>
                    <Button size="sm" onClick={() => setBulk(true)}>
                      Azioni…
                    </Button>
                  </div>
                )}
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
      {renaming && (
        <RenameDialog
          device={renaming}
          onClose={() => setRenaming(undefined)}
        />
      )}
      {dropMove.dialog}
      {bulk && chosen.length > 0 && (
        <BulkActionsDialog
          devices={chosen}
          groups={groups}
          canEdit={!!canEdit?.can}
          canCommand={!!canPower?.can}
          available={available}
          onDone={() => {
            devices.reactTable.resetRowSelection();
            setBulk(false);
          }}
          onClose={() => setBulk(false)}
        />
      )}
      {preparing && (
        <AdoptDialog
          device={preparing}
          groups={groups}
          onClose={() => setPreparing(undefined)}
        />
      )}
      {reassociating && (
        <ReassociateDialog
          {...reassociating}
          candidates={fleet.filter(
            (d) => EDITABLE.includes(d.enrollment) && d.presence === 'offline',
          )}
          groupName={actions.groupName}
          onClose={() => setReassociating(undefined)}
        />
      )}
    </ListView>
  );
}

export type Confirmation = {
  device: DeviceSummary;
  enrollment: 'rejected' | 'removed';
};
/** The new installation and, when recognised by its hardware, the device it replaces. */
type Reassociation = { request: DeviceSummary; device?: DeviceSummary };
type RowActions = {
  canEdit: boolean;
  groupName: (id: string) => string;
  move: (device: DeviceSummary) => void;
  rename: (device: DeviceSummary) => void;
  prepare: (device: DeviceSummary) => void;
  drag: (device?: DeviceSummary) => void;
  confirm: (confirmation: Confirmation) => void;
  reassociate: (reassociation: Reassociation) => void;
};

/**
 * Adozione (#96): the adoption state with, below it, the configuration state; a device waiting for adoption has
 * its Adotta here. Taking it in charge changes nothing on the device: no profile, no preparation, no command.
 * Success only from the server's answer, then the list (SSE) shows the new state.
 */
function AdoptionCell({
  device,
  actions,
}: {
  device: DeviceSummary;
  actions: RowActions;
}) {
  const { canEdit } = actions;
  const { replacement } = device;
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
              ) : replacement ? (
                // The row's presence is the old installation's; this one is the new one's.
                <span className="text-primary">
                  Nuova installazione in attesa ·{' '}
                  {PRESENCE[replacement.presence].label.toLowerCase()}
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
      {canEdit && replacement && (
        <Button
          size="xs"
          aria-label={`Riassocia la nuova installazione di ${device.name}`}
          onClick={() => actions.reassociate({ request: replacement, device })}
        >
          Riassocia
        </Button>
      )}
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
  const { mutate } = useUpdate<DeviceSummary, HttpError>();
  const { replacement, enrollment } = device;
  const editable = EDITABLE.includes(enrollment);
  const removable = REMOVABLE.includes(enrollment);
  // While the workstation is being prepared there is nothing to do from here.
  if (!actions.canEdit || (enrollment !== 'pending' && !removable)) {
    return null;
  }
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
          <>
            <DropdownMenuItem
              onSelect={() => actions.reassociate({ request: device })}
            >
              Riassocia a un dispositivo…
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
            {replacement && (
              <>
                <DropdownMenuItem
                  onSelect={() =>
                    actions.reassociate({ request: replacement, device })
                  }
                >
                  Riassocia nuova installazione…
                </DropdownMenuItem>
                {/* Two different computers with the same firmware identity: the request is its own device. */}
                <DropdownMenuItem
                  onSelect={() =>
                    mutate({
                      resource: 'devices',
                      id: replacement.id,
                      values: { enrollment: 'registered' },
                      successNotification: {
                        type: 'success',
                        message: 'Adottato come nuovo dispositivo',
                        description: replacement.name,
                      },
                      errorNotification: (error) => ({
                        type: 'error',
                        message: 'Adozione non riuscita',
                        description: error?.message,
                      }),
                    })
                  }
                >
                  Adotta come nuovo dispositivo
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() =>
                    actions.confirm({
                      device: replacement,
                      enrollment: 'rejected',
                    })
                  }
                >
                  Rifiuta nuova installazione
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {editable && (
              <>
                <DropdownMenuItem onSelect={() => actions.rename(device)}>
                  Rinomina…
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => actions.move(device)}>
                  Sposta in…
                </DropdownMenuItem>
              </>
            )}
            {/* Only with an effective profile; the dialog shows what else is missing. */}
            {ADOPTABLE.includes(enrollment) && device.profile && (
              <DropdownMenuItem onSelect={() => actions.prepare(device)}>
                Configura postazione
              </DropdownMenuItem>
            )}
            {editable && <DropdownMenuSeparator />}
            <DropdownMenuItem
              variant="destructive"
              onSelect={() =>
                actions.confirm({ device, enrollment: 'removed' })
              }
            >
              Rimuovi dispositivo
            </DropdownMenuItem>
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
  removed: {
    title: (name: string) => `Rimuovere ${name}?`,
    description:
      'ThinMe smette di gestirlo: l’agent viene disconnesso e le sue credenziali smettono di funzionare, niente più comandi, configurazione né assistenza. Il PC non viene spento né ripristinato: la sessione in corso, l’ultima configurazione applicata e i dati restano. Sparisce dalla lista, lo storico resta. Per gestirlo di nuovo esegui sul PC il comando di Aggiungi dispositivo con --nuova-registrazione in fondo e adotta la richiesta.',
    action: 'Rimuovi',
    done: 'Dispositivo rimosso',
  },
};

export function ConfirmDialog({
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
              non configuri la postazione. Per un PC rimosso dalla console
              aggiungi --nuova-registrazione in fondo al comando. Su un PC già
              registrato aggiorna l’agent e ne conserva identità e
              configurazione.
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

/** Rinomina (#101): only the name shown in ThinMe; the list (SSE) shows the new one. */
export function RenameDialog({
  device,
  onClose,
}: {
  device: DeviceSummary;
  onClose: () => void;
}) {
  const [name, setName] = useState(device.name);
  const { mutate, mutation } = useCustomMutation<DeviceSummary>();
  return (
    <FormDialog
      title={`Rinomina ${device.name}`}
      description="Cambia solo il nome mostrato in ThinMe: hostname, gruppo e configurazione del PC restano invariati."
      action="Salva"
      pending={mutation.isPending}
      disabled={!name.trim() || name.trim() === device.name}
      error={mutation.error as HttpError | null}
      onSubmit={() =>
        mutate(
          {
            url: `/api/devices/${device.id}/name`,
            method: 'patch',
            values: { name: name.trim() },
            successNotification: false,
            errorNotification: false,
          },
          { onSuccess: onClose },
        )
      }
      onClose={onClose}
    >
      <FormField id="device-name" label="Nome">
        <Input
          id="device-name"
          autoComplete="off"
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/**
 * Riassocia (#97): a new installation takes the place of an offline device. Proposed in the old device's row when
 * the hardware matches; from a separate request the admin picks the device. The server checks everything again.
 */
export function ReassociateDialog({
  request,
  device,
  candidates,
  groupName,
  onClose,
}: {
  request: DeviceSummary;
  /** The recognised device; none = the admin chooses among `candidates`. */
  device?: DeviceSummary;
  candidates: DeviceSummary[];
  groupName: (id: string) => string;
  onClose: () => void;
}) {
  const [targetId, setTargetId] = useState(device?.id);
  const target = device ?? candidates.find((d) => d.id === targetId);
  const { mutate, mutation } = useUpdate<DeviceSummary, HttpError>();
  return (
    <FormDialog
      title={
        target
          ? `Riassociare la nuova installazione a ${target.name}?`
          : 'Riassocia la nuova installazione'
      }
      description="Sul PC non viene eseguito nulla: la nuova installazione resta da configurare."
      action="Riassocia"
      pending={mutation.isPending}
      disabled={!target}
      error={mutation.error}
      onSubmit={() =>
        mutate(
          {
            resource: 'devices',
            id: request.id,
            values: { enrollment: 'registered', replaces: target!.id },
            successNotification: {
              type: 'success',
              message: 'Installazione riassociata',
              description: target!.name,
            },
            errorNotification: false,
          },
          { onSuccess: onClose },
        )
      }
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 text-sm">
        {!device && (
          <FormField
            id="reassociate-target"
            label="Dispositivo da sostituire"
            description="Solo dispositivi offline. Se è un computer diverso, adotta la richiesta come nuovo dispositivo."
          >
            <Select value={targetId} onValueChange={setTargetId}>
              <SelectTrigger id="reassociate-target" className="w-full">
                <SelectValue placeholder="Scegli un dispositivo" />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name} · {groupName(d.groupId)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        )}
        <dl className="grid grid-cols-[8rem_1fr_1fr] gap-x-4 gap-y-1.5">
          <span />
          <dt className="font-medium">Vecchia installazione</dt>
          <dt className="font-medium">Nuova installazione</dt>
          <Row label="Stato" old={target && <Seen device={target} />}>
            {PRESENCE[request.presence].label} · {`richiesta il `}
            <DateTime value={request.createdAt} />
          </Row>
          <Row label="Hostname" old={target?.hostname}>
            {request.hostname}
          </Row>
          <Row label="IP" old={target?.addresses[0]}>
            {request.addresses[0]}
          </Row>
          <Row label="Seriale" old={target?.hardware?.serial}>
            {request.hardware?.serial}
          </Row>
          <Row label="Agent" old={target?.agentVersion}>
            {request.agentVersion}
          </Row>
          <Row label="Identificativo" old={target?.id.slice(0, 8)}>
            {request.id.slice(0, 8)}
          </Row>
        </dl>
        {target && (
          <p className="text-muted-foreground">
            La nuova installazione prende nome ({target.name}), gruppo (
            {groupName(target.groupId)}), profilo e personalizzazioni. La
            vecchia viene rimossa: le sue credenziali non funzionano più e il
            suo storico resta consultabile dalla nuova.
          </p>
        )}
      </div>
    </FormDialog>
  );
}

function Row({
  label,
  old,
  children,
}: {
  label: string;
  old?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate">{old || '—'}</dd>
      <dd className="min-w-0 truncate">{children || '—'}</dd>
    </>
  );
}

const Seen = ({ device }: { device: DeviceSummary }) =>
  device.lastSeenAt ? (
    <>
      Offline · ultimo contatto <DateTime value={device.lastSeenAt} />
    </>
  ) : (
    'Offline'
  );
