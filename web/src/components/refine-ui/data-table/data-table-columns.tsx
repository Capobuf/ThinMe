import type { Table } from '@tanstack/react-table';
import { Columns3, GripVertical } from 'lucide-react';
import { useLayoutEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { cn } from '@/lib/utils';

type Saved = { order: string[]; visibility: Record<string, boolean> };

const storageKey = (id: string) => `thinme.table.${id}`;

/** Order and visibility a user chose for one list, in this browser. */
function loadColumns(id: string): Saved | undefined {
  try {
    return (
      JSON.parse(localStorage.getItem(storageKey(id)) ?? 'null') ?? undefined
    );
  } catch {
    return undefined;
  }
}

/**
 * Columns menu in the table header (UI.md §4.2): show, hide and reorder the labelled columns, by dragging or
 * with the arrow keys on the handle. Unlabelled ones (row actions) keep their place at the end.
 */
export function DataTableColumns<TData>({
  table,
  id,
}: {
  table: Table<TData>;
  /** Where the choice is kept; without it, it lasts until the page is left. */
  id?: string;
}) {
  const [dragging, setDragging] = useState<string>();
  // Before the first paint, so a saved order does not flash the default one.
  useLayoutEffect(() => {
    const saved = id && loadColumns(id);
    if (!saved) return;
    table.setColumnOrder(saved.order);
    table.setColumnVisibility((current) => ({
      ...current,
      ...saved.visibility,
    }));
  }, [id, table]);
  const columns = table
    .getAllLeafColumns()
    .filter((column) => typeof column.columnDef.header === 'string');
  const ids = columns.map((column) => column.id);

  const save = (order: string[], visibility: Record<string, boolean>) => {
    table.setColumnOrder(order);
    table.setColumnVisibility((current) => ({ ...current, ...visibility }));
    if (id) {
      localStorage.setItem(
        storageKey(id),
        JSON.stringify({ order, visibility }),
      );
    }
  };
  const visibility = () =>
    Object.fromEntries(columns.map((c) => [c.id, c.getIsVisible()]));
  const move = (from: string, to: number) => {
    const order = ids.filter((column) => column !== from);
    order.splice(Math.max(0, Math.min(to, order.length)), 0, from);
    save(order, visibility());
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Colonne"
          title="Colonne"
          className="text-muted-foreground"
        >
          <Columns3 aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 gap-1 p-1">
        <p className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
          Colonne
        </p>
        <ul aria-label="Colonne della tabella" className="flex flex-col">
          {columns.map((column, index) => {
            const label = column.columnDef.header as string;
            return (
              <li
                key={column.id}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move';
                  setDragging(column.id);
                }}
                onDragOver={(event) => {
                  if (!dragging || dragging === column.id) return;
                  event.preventDefault();
                  move(dragging, index);
                }}
                onDragEnd={() => setDragging(undefined)}
                className={cn(
                  'flex h-8 items-center gap-2 rounded-md pr-2 transition-colors hover:bg-muted',
                  dragging === column.id && 'bg-muted opacity-60',
                )}
              >
                <button
                  type="button"
                  aria-label={`Sposta ${label}: frecce su e giù`}
                  className="flex h-full cursor-grab items-center rounded-md px-1 text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing"
                  onKeyDown={(event) => {
                    const step =
                      event.key === 'ArrowUp'
                        ? -1
                        : event.key === 'ArrowDown'
                          ? 1
                          : 0;
                    if (!step) return;
                    event.preventDefault();
                    move(column.id, index + step);
                  }}
                >
                  <GripVertical aria-hidden className="size-4" />
                </button>
                <label className="flex flex-1 items-center gap-2 text-sm">
                  <Checkbox
                    checked={column.getIsVisible()}
                    disabled={!column.getCanHide()}
                    onCheckedChange={(on) =>
                      save(ids, { ...visibility(), [column.id]: on === true })
                    }
                  />
                  {label}
                </label>
              </li>
            );
          })}
        </ul>
        <Button
          variant="ghost"
          size="sm"
          className="justify-start text-muted-foreground"
          onClick={() => {
            table.resetColumnOrder();
            table.resetColumnVisibility();
            if (id) localStorage.removeItem(storageKey(id));
          }}
        >
          Ripristina predefinite
        </Button>
      </PopoverContent>
    </Popover>
  );
}
