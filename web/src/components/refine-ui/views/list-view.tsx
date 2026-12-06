import type { PropsWithChildren, ReactNode } from 'react';
import { cn } from '@/lib/utils';

type ListViewProps = PropsWithChildren<{
  className?: string;
}>;

export function ListView({ children, className }: ListViewProps) {
  return (
    <div className={cn('flex flex-col', 'gap-6', className)}>{children}</div>
  );
}

type ListHeaderProps = {
  title: string;
  /** The page's actions, primary one last. */
  actions?: ReactNode;
};

/** Refine block, adapted: page title and the page's own actions; no breadcrumb, the sidebar shows where you are. */
export const ListViewHeader = ({ title, actions }: ListHeaderProps) => (
  <div className={cn('flex', 'items-center', 'justify-between', 'gap-4')}>
    <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
    {actions && <div className="flex items-center gap-2">{actions}</div>}
  </div>
);

ListView.displayName = 'ListView';
