import type { BaseRecord, HttpError } from '@refinedev/core';
import type { UseTableReturnType } from '@refinedev/react-table';
import { flexRender } from '@tanstack/react-table';
import type { ReactNode } from 'react';
import { DataTableColumns } from '@/components/refine-ui/data-table/data-table-columns';
import { DataTablePagination } from '@/components/refine-ui/data-table/data-table-pagination';
import { DataTableSorter } from '@/components/refine-ui/data-table/data-table-sorter';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

type DataTableProps<TData extends BaseRecord> = {
  table: UseTableReturnType<TData, HttpError>;
  /** Shown when there are no rows; say why and what to do. */
  empty: ReactNode;
  /** false for resources listed whole (pagination mode "off"): only the count is shown. */
  paginated?: boolean;
  /** Search, filters and their reset, in the panel above the rows. */
  toolbar?: ReactNode;
  /** Keeps the columns chosen in the header menu, per list, in this browser. */
  id?: string;
};

// First load only: a refetch (SSE, filters) keeps the rows on screen.
const SKELETON_ROWS = 6;

/** Refine block, adapted (UI.md §4.2): one panel with toolbar, rows and footer, shared by every list. */
export function DataTable<TData extends BaseRecord>({
  table,
  empty,
  paginated = true,
  toolbar,
  id,
}: DataTableProps<TData>) {
  const {
    reactTable,
    reactTable: { getHeaderGroups, getRowModel, getVisibleLeafColumns },
    refineCore: {
      tableQuery,
      currentPage,
      setCurrentPage,
      pageCount,
      pageSize,
      setPageSize,
    },
  } = table;
  const columns = getVisibleLeafColumns();
  const rows = getRowModel().rows;
  // The columns menu sits in the row actions' header; a list without them gets a narrow column for it.
  const menuColumn = columns.some((column) => column.id === 'actions')
    ? 'actions'
    : undefined;
  const menu = <DataTableColumns table={reactTable} id={id} />;
  const span = columns.length + (menuColumn ? 0 : 1);

  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card shadow-xs">
      {toolbar && (
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          {toolbar}
        </div>
      )}
      <Table className="table-fixed">
        <TableHeader className="bg-muted/40">
          {getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id} className="hover:bg-transparent">
              {headerGroup.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                return (
                  <TableHead
                    key={header.id}
                    style={{ width: header.column.getSize() }}
                    aria-sort={
                      sorted === 'asc'
                        ? 'ascending'
                        : sorted === 'desc'
                          ? 'descending'
                          : undefined
                    }
                    className="h-9 px-3 text-xs font-medium text-muted-foreground first:pl-4 last:pr-4"
                  >
                    {header.column.id === menuColumn ? (
                      <div className="flex justify-end">
                        {flexRender(
                          header.column.columnDef.header,
                          header.getContext(),
                        )}
                        {menu}
                      </div>
                    ) : header.isPlaceholder ? null : header.column.getCanSort() ? (
                      <DataTableSorter column={header.column}>
                        {flexRender(
                          header.column.columnDef.header,
                          header.getContext(),
                        )}
                      </DataTableSorter>
                    ) : (
                      flexRender(
                        header.column.columnDef.header,
                        header.getContext(),
                      )
                    )}
                  </TableHead>
                );
              })}
              {!menuColumn && (
                <TableHead className="h-9 w-12 pr-2 text-right">
                  {menu}
                </TableHead>
              )}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {tableQuery.isLoading ? (
            Array.from({ length: SKELETON_ROWS }, (_, index) => (
              <TableRow
                key={index}
                aria-hidden
                className="hover:bg-transparent"
              >
                {columns.map((column) => (
                  <TableCell
                    key={column.id}
                    className="h-11 px-3 first:pl-4 last:pr-4"
                  >
                    <Skeleton className="h-3.5 w-2/3" />
                  </TableCell>
                ))}
                {!menuColumn && <TableCell />}
              </TableRow>
            ))
          ) : tableQuery.isError ? (
            <TableRow className="hover:bg-transparent">
              <TableCell
                colSpan={span}
                role="alert"
                className="py-10 text-center whitespace-normal"
              >
                <p className="font-medium text-destructive">
                  Impossibile caricare i dati.
                </p>
                <p className="text-muted-foreground">
                  {tableQuery.error.message}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => void tableQuery.refetch()}
                >
                  Riprova
                </Button>
              </TableCell>
            </TableRow>
          ) : rows.length ? (
            rows.map((row) => (
              <TableRow
                key={row.original?.id ?? row.id}
                data-state={row.getIsSelected() && 'selected'}
                className="hover:bg-muted/40 focus-within:bg-muted/40"
              >
                {row.getVisibleCells().map((cell) => (
                  <TableCell
                    key={cell.id}
                    className="h-11 px-3 first:pl-4 last:pr-4"
                  >
                    <div className="truncate">
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext(),
                      )}
                    </div>
                  </TableCell>
                ))}
                {!menuColumn && <TableCell />}
              </TableRow>
            ))
          ) : (
            <TableRow className="hover:bg-transparent">
              <TableCell
                colSpan={span}
                className="py-12 text-center whitespace-normal text-muted-foreground"
              >
                {empty}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {!tableQuery.isLoading && rows.length > 0 && (
        <div className="flex min-h-12 items-center border-t px-4 py-2 text-sm text-muted-foreground">
          {paginated ? (
            <DataTablePagination
              currentPage={currentPage}
              pageCount={pageCount}
              setCurrentPage={setCurrentPage}
              pageSize={pageSize}
              setPageSize={setPageSize}
              total={tableQuery.data?.total}
            />
          ) : (
            <span className="tabular-nums">
              {rows.length} {rows.length === 1 ? 'elemento' : 'elementi'}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

DataTable.displayName = 'DataTable';
