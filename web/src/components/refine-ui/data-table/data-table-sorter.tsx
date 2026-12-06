import type { Column } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import type { ReactNode } from 'react';

/** Refine block, adapted: the whole header is the sort button; one column at a time, as the API sorts. */
export function DataTableSorter<TData>({
  column,
  children,
}: {
  column: Column<TData>;
  children: ReactNode;
}) {
  const label =
    typeof column.columnDef.header === 'string'
      ? column.columnDef.header
      : column.id;
  const sorted = column.getIsSorted();
  const Icon =
    sorted === 'desc' ? ArrowDown : sorted === 'asc' ? ArrowUp : ChevronsUpDown;

  return (
    <button
      type="button"
      onClick={() => column.toggleSorting()}
      title={
        sorted
          ? `${label}: ordine ${sorted === 'asc' ? 'crescente' : 'decrescente'}`
          : `Ordina per ${label}`
      }
      className="-ml-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[sorted=true]:text-foreground"
      data-sorted={!!sorted}
    >
      {children}
      <Icon
        aria-hidden
        className={sorted ? 'size-3.5 text-primary' : 'size-3.5 opacity-60'}
      />
    </button>
  );
}

DataTableSorter.displayName = 'DataTableSorter';
