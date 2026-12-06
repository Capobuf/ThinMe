import type { ReactNode } from 'react';
import { TONE_DOT, TONE_TEXT, type Tone } from '@/lib/presence';
import { cn } from '@/lib/utils';

/** A state as dot and label (UI.md §6.2): the colour is never alone, the label says it. */
export function Status({
  tone,
  children,
  detail,
}: {
  tone: Tone;
  children: ReactNode;
  /** Secondary line, under the label. */
  detail?: ReactNode;
}) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className={cn('flex items-center gap-2', TONE_TEXT[tone])}>
        <span
          aria-hidden
          className={cn(
            'size-2 shrink-0 rounded-full ring-3 transition-colors duration-normal',
            TONE_DOT[tone],
          )}
        />
        <span className="truncate">{children}</span>
      </span>
      {detail && (
        <span className="pl-4 text-xs whitespace-normal text-muted-foreground">
          {detail}
        </span>
      )}
    </span>
  );
}
