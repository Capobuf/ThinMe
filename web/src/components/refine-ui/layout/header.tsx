import { useRefineOptions } from '@refinedev/core';
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';

/** Refine block, adapted: on narrow screens only, to open the sidebar; on desktop the sidebar carries title and user menu. */
export const Header = () => {
  const { isMobile } = useSidebar();
  const { title } = useRefineOptions();

  if (!isMobile) return null;
  return (
    <header
      className={cn(
        'sticky',
        'top-0',
        'z-40',
        'flex',
        'h-12',
        'shrink-0',
        'items-center',
        'gap-2',
        'border-b',
        'bg-sidebar',
        'px-2',
      )}
    >
      <SidebarTrigger />
      <div className={cn('flex', 'items-center', 'gap-2', '[&>svg]:size-4')}>
        {title.icon}
        <span className="text-sm font-semibold">{title.text}</span>
      </div>
    </header>
  );
};

Header.displayName = 'Header';
