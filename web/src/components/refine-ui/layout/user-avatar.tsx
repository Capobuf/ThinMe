import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

/** Refine block, adapted: initials of the display name; accounts have no picture. */
export function UserAvatar({ name }: { name: string }) {
  return (
    <Avatar className={cn('size-8', 'rounded-lg')}>
      <AvatarFallback className="rounded-lg">{initials(name)}</AvatarFallback>
    </Avatar>
  );
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return (
    (words[0]?.[0] ?? '') + (words.length > 1 ? words.at(-1)![0] : '')
  ).toUpperCase();
}

UserAvatar.displayName = 'UserAvatar';
