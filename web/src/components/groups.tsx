import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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

/** The device tree (UI.md §5.3): the company at the root, counts including subgroups. */
export function GroupTree({
  groups,
  counts,
  selected,
  onSelect,
  onAction,
}: {
  groups: GroupSummary[];
  /** Devices directly in each group. */
  counts: Map<string, number>;
  selected: string;
  onSelect: (id: string) => void;
  /** Absent for roles that cannot change groups. */
  onAction?: (action: GroupAction, group: GroupSummary) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const hidden = new Set(
    [...collapsed].flatMap((id) =>
      [...subtree(groups, id)].filter((g) => g !== id),
    ),
  );

  return (
    <ul role="tree" aria-label="Gruppi" className="flex flex-col gap-0.5">
      {ordered(groups)
        .filter(({ group }) => !hidden.has(group.id))
        .map(({ group, depth }) => {
          const hasChildren = groups.some((g) => g.parentId === group.id);
          const open = !collapsed.has(group.id);
          const total = [...subtree(groups, group.id)].reduce(
            (sum, id) => sum + (counts.get(id) ?? 0),
            0,
          );
          const root = group.parentId === null;
          return (
            <li
              key={group.id}
              role="treeitem"
              aria-level={depth + 1}
              aria-selected={group.id === selected}
              aria-expanded={hasChildren ? open : undefined}
              className={cn(
                'group/row flex items-center rounded-md text-sm hover:bg-muted',
                group.id === selected && 'bg-muted font-medium',
              )}
              style={{ paddingLeft: `${depth * 0.75}rem` }}
            >
              {hasChildren ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${open ? 'Comprimi' : 'Espandi'} ${group.name}`}
                  onClick={() => toggle(group.id)}
                >
                  {open ? (
                    <ChevronDown aria-hidden />
                  ) : (
                    <ChevronRight aria-hidden />
                  )}
                </Button>
              ) : (
                <span className="size-7 shrink-0" />
              )}
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md py-1.5 pr-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                onClick={() => onSelect(group.id)}
              >
                <span className="truncate" title={group.name}>
                  {group.name}
                </span>
                <span className="text-xs font-normal text-muted-foreground">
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
                    >
                      <MoreHorizontal aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem
                      onSelect={() => onAction('create', group)}
                    >
                      Nuovo sottogruppo
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => onAction('configure', group)}
                    >
                      Configura
                    </DropdownMenuItem>
                    {!root && (
                      <>
                        <DropdownMenuItem
                          onSelect={() => onAction('rename', group)}
                        >
                          Rinomina
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => onAction('move', group)}
                        >
                          Sposta
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => onAction('delete', group)}
                        >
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
    </ul>
  );
}
