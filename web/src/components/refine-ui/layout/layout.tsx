import type { PropsWithChildren } from 'react';
import { Header } from '@/components/refine-ui/layout/header';
import { Sidebar } from '@/components/refine-ui/layout/sidebar';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';

/** Refine block, adapted: light theme only (UI.md §2.4); fluid main on the grey workspace, no global max width (UI.md §3.1). */
export function Layout({ children }: PropsWithChildren) {
  return (
    <SidebarProvider>
      <Sidebar />
      <SidebarInset>
        <Header />
        <div className="flex w-full min-w-0 flex-1 flex-col p-4 lg:p-6">
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

Layout.displayName = 'Layout';
