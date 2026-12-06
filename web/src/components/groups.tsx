import {
  Building2,
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { DataTableSearch } from '@/components/refine-ui/data-table/data-table-toolbar';
import { Button } from '@/components/ui/button';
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
import { cn } from '@/lib/utils';
import { ordered, subtree } from '@/lib/groups';
import type { GroupSummary } from '../../../server/src/config/config.types';

export function GroupSelect({
  id,
  groups,
  value,
  onChange,
  exclude,
}: {
  id: string;
  groups: GroupSummary[];
  value?: string;
  onChange: (id: string) => void;
  /** Groups that cannot be chosen: they are left out. */
  exclude?: Set<string>;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Scegli un gruppo" />
      </SelectTrigger>
      <SelectContent>
        {ordered(groups)
          .filter(({ group }) => !exclude?.has(group.id))
          .map(({ group, depth }) => (
            <SelectItem key={group.id} value={group.id}>
              <span style={{ paddingLeft: `${depth}rem` }}>{group.name}</span>
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}

export type GroupAction = 'create' | 'rename' | 'move' | 'configure' | 'delete';

/**
 * The device tree (UI.md §5.3): the company at the root, counts including subgroups, search by name, and the
 * groups as drop targets while a device is dragged.
 */
export function GroupTree({
  groups,
  counts,
  selected,
  onSelect,
  onAction,
  drop,
}: {
  groups: GroupSummary[];
  /** Devices directly in each group. */
  counts: Map<string, number>;
  selected: string;
  onSelect: (id: string) => void;
  /** Absent for roles that cannot change groups. */
  onAction?: (action: GroupAction, group: GroupSummary) => void;
  /** While a device is dragged: its group, which is not a target, and what a drop does. */
  drop?: { from: string; onDrop: (groupId: string) => void };
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [over, setOver] = useState<string>();
  const [search, setSearch] = useState('');
  const toggle = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const q = search.trim().toLowerCase();
  // Searching shows the matches with their ancestors, whatever is collapsed.
  const matches = groups.filter((g) => g.name.toLowerCase().includes(q));
  const visible = (id: string) =>
    q
      ? matches.some((g) => subtree(groups, id).has(g.id))
      : ![...collapsed].some((c) => c !== id && subtree(groups, c).has(id));

  return (
    <div className="flex flex-col gap-2">
      <DataTableSearch
        aria-label="Cerca gruppi"
        placeholder="Cerca gruppo"
        className="sm:w-full"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <ul role="tree" aria-label="Gruppi" className="flex flex-col">
        {ordered(groups)
          .filter(({ group }) => visible(group.id))
          .map(({ group, depth }) => {
            const hasChildren = groups.some((g) => g.parentId === group.id);
            const open = !!q || !collapsed.has(group.id);
            const total = [...subtree(groups, group.id)].reduce(
              (sum, id) => sum + (counts.get(id) ?? 0),
              0,
            );
            const root = group.parentId === null;
            const isSelected = group.id === selected;
            const Icon = root
              ? Building2
              : open && hasChildren
                ? FolderOpen
                : Folder;
            const target = !!drop && drop.from !== group.id;
            return (
              <li
                key={group.id}
                role="treeitem"
                aria-level={depth + 1}
                aria-selected={isSelected}
                aria-expanded={hasChildren ? open : undefined}
                className={cn(
                  'group/row flex h-8 items-center rounded-md text-sm transition-colors',
                  isSelected
                    ? 'bg-primary/10 font-medium text-primary'
                    : 'hover:bg-muted',
                  target &&
                    over === group.id &&
                    'bg-primary/15 ring-2 ring-primary/50 ring-inset',
                )}
                // Only valid targets accept the drop; anywhere else the browser cancels it.
                onDragOver={(event) => {
                  if (!target) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setOver(group.id);
                }}
                onDragLeave={(event) => {
                  if (
                    !event.currentTarget.contains(event.relatedTarget as Node)
                  )
                    setOver(undefined);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  setOver(undefined);
                  if (target) drop.onDrop(group.id);
                }}
              >
                {/* One guide per ancestor, under its chevron. */}
                {Array.from({ length: depth }, (_, level) => (
                  <span
                    key={level}
                    aria-hidden
                    className="relative h-full w-4 shrink-0 before:absolute before:inset-y-0 before:left-3.5 before:border-l before:border-border"
                  />
                ))}
                {hasChildren ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground hover:bg-transparent"
                    aria-label={`${open ? 'Comprimi' : 'Espandi'} ${group.name}`}
                    disabled={!!q}
                    onClick={() => toggle(group.id)}
                  >
                    <ChevronRight
                      aria-hidden
                      className={cn(
                        'transition-transform duration-control',
                        open && 'rotate-90',
                      )}
                    />
                  </Button>
                ) : (
                  <span className="size-7 shrink-0" />
                )}
                <button
                  type="button"
                  className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pr-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  onClick={() => onSelect(group.id)}
                >
                  <Icon
                    aria-hidden
                    className={cn(
                      'size-4 shrink-0',
                      !isSelected && 'text-muted-foreground',
                    )}
                  />
                  <span className="truncate" title={group.name}>
                    {group.name}
                  </span>
                  <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">
                    {total}
                  </span>
                </button>
                {onAction && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Azioni per ${group.name}`}
                        className="text-muted-foreground opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100 data-[state=open]:opacity-100"
                      >
                        <MoreHorizontal aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="min-w-48">
                      <DropdownMenuItem
                        onSelect={() => onAction('create', group)}
                      >
                        <FolderPlus aria-hidden />
                        Nuovo sottogruppo
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => onAction('configure', group)}
                      >
                        <SlidersHorizontal aria-hidden />
                        Configura
                      </DropdownMenuItem>
                      {!root && (
                        <>
                          <DropdownMenuItem
                            onSelect={() => onAction('rename', group)}
                          >
                            <Pencil aria-hidden />
                            Rinomina
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => onAction('move', group)}
                          >
                            <FolderInput aria-hidden />
                            Sposta
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => onAction('delete', group)}
                          >
                            <Trash2 aria-hidden />
                            Elimina
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            );
          })}
        {matches.length === 0 && (
          <li className="px-2 py-3 text-sm text-muted-foreground">
            Nessun gruppo corrisponde alla ricerca.
          </li>
        )}
      </ul>
    </div>
  );
}
