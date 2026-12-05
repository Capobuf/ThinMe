'use client';

import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';
import { useMemo } from 'react';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type DataTablePaginationProps = {
  currentPage: number;
  pageCount: number;
  setCurrentPage: (page: number) => void;
  pageSize: number;
  setPageSize: (size: number) => void;
  total?: number;
};

export function DataTablePagination({
  currentPage,
  pageCount,
  setCurrentPage,
  pageSize,
  setPageSize,
  total,
}: DataTablePaginationProps) {
  const pageSizeOptions = useMemo(() => {
    const baseOptions = [25, 50, 100];
    const optionsSet = new Set(baseOptions);

    if (!optionsSet.has(pageSize)) {
      optionsSet.add(pageSize);
    }

    return Array.from(optionsSet).sort((a, b) => a - b);
  }, [pageSize]);

  return (
    <div
      className={cn(
        'flex',
        'items-center',
        'justify-between',
        'flex-wrap',
        'px-2',
        'w-full',
        'gap-2',
      )}
    >
      <div
        className={cn(
          'flex-1',
          'text-sm',
          'text-muted-foreground',
          'whitespace-nowrap',
        )}
      >
        {typeof total === 'number'
          ? `${total} ${total === 1 ? 'elemento' : 'elementi'}`
          : null}
      </div>
      <div className={cn('flex', 'items-center', 'flex-wrap', 'gap-2')}>
        <div className={cn('flex', 'items-center', 'gap-2')}>
          <span className={cn('text-sm', 'font-medium')}>Righe per pagina</span>
          <Select
            value={`${pageSize}`}
            onValueChange={(v) => setPageSize(Number(v))}
          >
            <SelectTrigger className={cn('h-8', 'w-[70px]')}>
              <SelectValue placeholder={pageSize} />
            </SelectTrigger>
            <SelectContent side="top">
              {pageSizeOptions.map((size) => (
                <SelectItem key={size} value={`${size}`}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className={cn('flex', 'items-center', 'flex-wrap', 'gap-2')}>
          <div
            className={cn(
              'flex',
              'items-center',
              'justify-center',
              'text-sm',
              'font-medium',
            )}
          >
            Pagina {currentPage} di {pageCount}
          </div>
          <div className={cn('flex', 'items-center', 'gap-2')}>
            <Button
              variant="outline"
              className={cn('hidden', 'h-8', 'w-8', 'p-0', 'lg:flex')}
              onClick={() => setCurrentPage(1)}
              disabled={currentPage === 1}
              aria-label="Prima pagina"
            >
              <ChevronsLeft />
            </Button>
            <Button
              variant="outline"
              className={cn('h-8', 'w-8', 'p-0')}
              onClick={() => setCurrentPage(currentPage - 1)}
              disabled={currentPage === 1}
              aria-label="Pagina precedente"
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              className={cn('h-8', 'w-8', 'p-0')}
              onClick={() => setCurrentPage(currentPage + 1)}
              disabled={currentPage === pageCount}
              aria-label="Pagina successiva"
            >
              <ChevronRight />
            </Button>
            <Button
              variant="outline"
              className={cn('hidden', 'h-8', 'w-8', 'p-0', 'lg:flex')}
              onClick={() => setCurrentPage(pageCount)}
              disabled={currentPage === pageCount}
              aria-label="Ultima pagina"
            >
              <ChevronsRight />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

DataTablePagination.displayName = 'DataTablePagination';
