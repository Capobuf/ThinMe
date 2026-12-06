import { PlusCircle, Search, X } from 'lucide-react';
import type { ComponentProps } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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

/** One multiple-choice filter of a list: options with their counts, the choice shown on the button. */
export function DataTableFilter({
  title,
  options,
  selected,
  onChange,
}: {
  title: string;
  options: FilterOption[];
  selected: string[];
  onChange: (values: string[]) => void;
}) {
  const chosen = options.filter((option) => selected.includes(option.value));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(chosen.length === 0 && 'border-dashed')}
        >
          <PlusCircle aria-hidden />
          {title}
          {chosen.length > 0 && (
            <Badge
              variant="secondary"
              className="-mr-1 rounded-sm bg-primary/10 px-1.5 text-primary"
            >
              {chosen.length === 1
                ? chosen[0].label
                : `${chosen.length} selezionati`}
            </Badge>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-52">
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={selected.includes(option.value)}
            // Stay open: several values are usually picked in a row.
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(on) =>
              onChange(
                on
                  ? [...selected, option.value]
                  : selected.filter((value) => value !== option.value),
              )
            }
          >
            {option.label}
            <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">
              {option.count}
            </span>
          </DropdownMenuCheckboxItem>
        ))}
        {chosen.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange([])}>
              Rimuovi filtro
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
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
