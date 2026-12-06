import {
  CanAccess,
  useMenu,
  useOne,
  useRefineOptions,
  type TreeMenuItem,
} from '@refinedev/core';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { UserMenu } from '@/components/refine-ui/layout/user-menu';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sidebar as ShadcnSidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import type { GeneralSettings } from '../../../../../server/src/settings/settings.types';

/** Refine block, rebuilt on the shadcn sidebar: brand, resource groups (meta.group), user menu at the bottom. */
export function Sidebar() {
  const { menuItems, selectedKey } = useMenu();

  return (
    <ShadcnSidebar collapsible="icon">
      <SidebarHeader className="h-14 justify-center border-b">
        <Brand />
      </SidebarHeader>
      <SidebarContent className="gap-0 py-2">
        {menuItems.map((item) =>
          item.meta?.group ? (
            <SidebarGroup key={item.key}>
              <SidebarGroupLabel>{label(item)}</SidebarGroupLabel>
              <SidebarMenu>
                {item.children.map((child) => (
                  <MenuEntry
                    key={child.key}
                    item={child}
                    selectedKey={selectedKey}
                  />
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ) : (
            <SidebarGroup key={item.key}>
              <SidebarMenu>
                <MenuEntry item={item} selectedKey={selectedKey} />
              </SidebarMenu>
            </SidebarGroup>
          ),
        )}
      </SidebarContent>
      <SidebarFooter className="border-t">
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />
    </ShadcnSidebar>
  );
}

function Brand() {
  const { title } = useRefineOptions();
  // Same query as Impostazioni › Generali, so a rename shows here at once.
  const { result: settings } = useOne<GeneralSettings>({
    resource: 'settings',
    id: 'general',
  });

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton size="lg" asChild className="hover:bg-transparent">
          <Link to="/">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground [&>svg]:size-4">
              {title.icon}
            </span>
            <span className="grid flex-1 leading-tight">
              <span className="truncate font-semibold">{title.text}</span>
              {settings?.companyName && (
                <span className="truncate text-xs text-muted-foreground">
                  {settings.companyName}
                </span>
              )}
            </span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

type EntryProps = { item: TreeMenuItem; selectedKey?: string };

function MenuEntry({ item, selectedKey }: EntryProps) {
  const { open, isMobile } = useSidebar();

  if (item.children.length === 0) {
    // Hide what the role cannot open (accessControlProvider); the server enforces it anyway.
    return (
      <CanAccess resource={item.name} action="list">
        <SidebarMenuItem>
          <SidebarMenuButton
            asChild
            isActive={item.key === selectedKey}
            tooltip={label(item)}
          >
            <Link to={item.route ?? ''}>
              {item.meta?.icon}
              <span>{label(item)}</span>
            </Link>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </CanAccess>
    );
  }

  const childSelected = item.children.some((c) => c.key === selectedKey);

  // Collapsed to icons there is no room for sub-items: they open in a menu beside the icon.
  if (!open && !isMobile) {
    return (
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton isActive={childSelected} tooltip={label(item)}>
              {item.meta?.icon}
              <span>{label(item)}</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="min-w-40">
            {item.children.map((child) => (
              <CanAccess key={child.key} resource={child.name} action="list">
                <DropdownMenuItem asChild>
                  <Link to={child.route ?? ''}>{label(child)}</Link>
                </DropdownMenuItem>
              </CanAccess>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    );
  }

  return (
    <Collapsible
      asChild
      defaultOpen={childSelected}
      className="group/collapsible"
    >
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton tooltip={label(item)}>
            {item.meta?.icon}
            <span>{label(item)}</span>
            <ChevronRight
              aria-hidden
              className="ml-auto text-muted-foreground transition-transform duration-control group-data-[state=open]/collapsible:rotate-90"
            />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {item.children.map((child) => (
              <CanAccess key={child.key} resource={child.name} action="list">
                <SidebarMenuSubItem>
                  <SidebarMenuSubButton
                    asChild
                    isActive={child.key === selectedKey}
                  >
                    <Link to={child.route ?? ''}>{label(child)}</Link>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              </CanAccess>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

function label(item: TreeMenuItem): string {
  return String(item.meta?.label ?? item.label ?? item.name);
}

Sidebar.displayName = 'Sidebar';
