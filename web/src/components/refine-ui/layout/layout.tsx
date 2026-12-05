import type { PropsWithChildren } from 'react';
import { Header } from '@/components/refine-ui/layout/header';
import { Sidebar } from '@/components/refine-ui/layout/sidebar';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';

/** Refine block, adapted: light theme only (UI.md §2.4), the user menu sits in the sidebar footer. */
export function Layout({ children }: PropsWithChildren) {
  return (
    <SidebarProvider>
      <Sidebar />
      <SidebarInset>
        <Header />
        <main
          className={cn(
            'mx-auto',
            'flex',
            'w-full',
            'max-w-7xl',
            'flex-1',
            'flex-col',
            'p-4',
            'lg:p-6',
          )}
        >
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

Layout.displayName = 'Layout';
