import { ListFilter, Search, X } from 'lucide-react';
import type { ComponentProps } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** Search box of a list toolbar (UI.md §4.2); the page decides what it searches and where the text lives. */
export function DataTableSearch({
  className,
  ...props
}: ComponentProps<typeof Input>) {
  return (
    <div className={cn('relative w-full sm:w-64', className)}>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input type="search" className="pl-8" {...props} />
    </div>
  );
}

type FilterOption = { value: string; label: string; count: number };
export type Filter = {
  id: string;
  title: string;
  options: FilterOption[];
  selected: string[];
};

/**
 * All the filters of a list behind one Filtri button (UI.md §4.2): one submenu each, options with their counts;
 * the active ones stay visible beside it, each removable.
 */
export function DataTableFilters({
  filters,
  onChange,
}: {
  filters: Filter[];
  onChange: (id: string, values: string[]) => void;
}) {
  const active = filters.filter((filter) => filter.selected.length > 0);
  const total = active.reduce((sum, f) => sum + f.selected.length, 0);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <ListFilter aria-hidden />
            Filtri
            {total > 0 && (
              <Badge
                variant="secondary"
                className="-mr-1 h-4.5 min-w-4.5 rounded-sm bg-primary/10 px-1 text-primary tabular-nums"
              >
                {total}
              </Badge>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          {filters.map((filter) => (
            <DropdownMenuSub key={filter.id}>
              <DropdownMenuSubTrigger>
                {filter.title}
                {filter.selected.length > 0 && (
                  <span className="ml-auto text-xs text-primary tabular-nums">
                    {filter.selected.length}
                  </span>
                )}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-52">
                {filter.options.length === 0 && (
                  <p className="px-2 py-1.5 text-sm text-muted-foreground">
                    Nessun valore
                  </p>
                )}
                {filter.options.map((option) => (
                  <DropdownMenuCheckboxItem
                    key={option.value}
                    checked={filter.selected.includes(option.value)}
                    // Stay open: several values are usually picked in a row.
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={(on) =>
                      onChange(
                        filter.id,
                        on
                          ? [...filter.selected, option.value]
                          : filter.selected.filter((v) => v !== option.value),
                      )
                    }
                  >
                    {option.label}
                    <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">
                      {option.count}
                    </span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ))}
          {total > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => active.forEach((f) => onChange(f.id, []))}
              >
                Rimuovi tutti i filtri
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {active.map((filter) => {
        const labels = filter.options
          .filter((option) => filter.selected.includes(option.value))
          .map((option) => option.label);
        return (
          <span
            key={filter.id}
            className="inline-flex h-7 max-w-64 items-center gap-1 rounded-md border bg-muted/40 pl-2 text-xs animate-in fade-in-0 zoom-in-98 duration-control"
          >
            <span className="text-muted-foreground">{filter.title}:</span>
            <span className="truncate font-medium">{labels.join(', ')}</span>
            <button
              type="button"
              aria-label={`Rimuovi filtro ${filter.title}`}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={() => onChange(filter.id, [])}
            >
              <X aria-hidden className="size-3.5" />
            </button>
          </span>
        );
      })}
    </>
  );
}

/** Clears search and filters at once; only while something is set. */
export function DataTableReset({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick}>
      Reimposta
      <X aria-hidden />
    </Button>
  );
}
