import {
  Authenticated,
  ErrorComponent,
  type IResourceItem,
  Refine,
} from '@refinedev/core';
import routerProvider, {
  DocumentTitleHandler,
  NavigateToResource,
  UnsavedChangesNotifier,
} from '@refinedev/react-router';
import {
  History,
  LayoutDashboard,
  Monitor,
  MonitorSmartphone,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { BrowserRouter, Outlet, Route, Routes } from 'react-router';
import { SignInForm } from '@/components/refine-ui/form/sign-in-form';
import { Layout } from '@/components/refine-ui/layout/layout';
import { Toaster } from '@/components/refine-ui/notification/toaster';
import { useNotificationProvider } from '@/components/refine-ui/notification/use-notification-provider';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Activities } from './pages/activities';
import { AssistViewer } from './pages/assist-viewer';
import { DeviceShow } from './pages/device-show';
import { Devices } from './pages/devices';
import { GeneralSettings } from './pages/general-settings';
import { Overview } from './pages/overview';
import { ProfileEdit, Profiles } from './pages/profiles';
import { Setup } from './pages/setup';
import { Users } from './pages/users';
import {
  accessControlProvider,
  authProvider,
  dataProvider,
  i18nProvider,
} from './providers';

const ACTION_TITLE: Record<string, string> = {
  show: 'Dettaglio',
  edit: 'Modifica',
  create: 'Nuovo',
};

/** Browser tab title: the page, then ThinMe; pages outside the resources are named by their path. */
function documentTitle({
  resource,
  action,
  pathname,
}: {
  resource?: IResourceItem;
  action?: string;
  pathname?: string;
}): string {
  const page = resource?.name
    ? [
        // "Generali" alone says little: settings pages carry their section.
        resource.meta?.parent === 'settings-menu' && 'Impostazioni',
        resource.meta?.label,
        action && ACTION_TITLE[action],
      ]
        .filter(Boolean)
        .join(' › ')
    : pathname === '/login'
      ? 'Accedi'
      : pathname === '/setup'
        ? 'Configurazione iniziale'
        : pathname?.endsWith('/assist')
          ? 'Assistenza remota'
          : 'Pagina non trovata';
  return `${page} · ThinMe`;
}

export default function App() {
  return (
    <BrowserRouter>
      <TooltipProvider>
        <Refine
          dataProvider={dataProvider}
          authProvider={authProvider}
          accessControlProvider={accessControlProvider}
          routerProvider={routerProvider}
          notificationProvider={useNotificationProvider}
          i18nProvider={i18nProvider}
          // Resources with meta.group are the sidebar sections (UI.md §3.1).
          resources={[
            { name: 'operations', meta: { label: 'Operatività', group: true } },
            {
              name: 'overview',
              list: '/',
              meta: {
                parent: 'operations',
                label: 'Panoramica',
                icon: <LayoutDashboard />,
              },
            },
            {
              name: 'devices',
              list: '/devices',
              show: '/devices/:id',
              meta: {
                parent: 'operations',
                label: 'Dispositivi',
                icon: <Monitor />,
              },
            },
            {
              name: 'activities',
              list: '/activities',
              meta: {
                parent: 'operations',
                label: 'Attività',
                icon: <History />,
              },
            },
            {
              name: 'configuration',
              meta: { label: 'Configurazione', group: true },
            },
            {
              name: 'profiles',
              list: '/profiles',
              create: '/profiles/new',
              edit: '/profiles/:id',
              meta: {
                parent: 'configuration',
                label: 'Profili',
                icon: <SlidersHorizontal />,
              },
            },
            {
              name: 'administration',
              meta: { label: 'Amministrazione', group: true },
            },
            {
              name: 'settings-menu',
              meta: {
                parent: 'administration',
                label: 'Impostazioni',
                icon: <Settings />,
              },
            },
            {
              name: 'settings',
              list: '/settings',
              meta: { parent: 'settings-menu', label: 'Generali' },
            },
            {
              name: 'users',
              list: '/settings/users',
              meta: { parent: 'settings-menu', label: 'Utenti' },
            },
          ]}
          options={{
            title: { text: 'ThinMe', icon: <MonitorSmartphone /> },
            disableTelemetry: true,
            syncWithLocation: true,
            warnWhenUnsavedChanges: true,
          }}
        >
          <Routes>
            <Route
              element={
                <Authenticated key="console">
                  <Layout>
                    <Outlet />
                  </Layout>
                </Authenticated>
              }
            >
              <Route index element={<Overview />} />
              <Route path="/devices" element={<Devices />} />
              <Route path="/devices/:id" element={<DeviceShow />} />
              <Route path="/profiles" element={<Profiles />} />
              <Route path="/profiles/new" element={<ProfileEdit />} />
              <Route path="/profiles/:id" element={<ProfileEdit />} />
              <Route path="/activities" element={<Activities />} />
              <Route path="/settings" element={<GeneralSettings />} />
              <Route path="/settings/users" element={<Users />} />
              <Route path="*" element={<ErrorComponent />} />
            </Route>
            {/* The assistance viewer takes the whole page, without the sidebar (UI.md §5.6). */}
            <Route
              element={
                <Authenticated key="viewer">
                  <Outlet />
                </Authenticated>
              }
            >
              <Route path="/devices/:id/assist" element={<AssistViewer />} />
            </Route>
            <Route
              element={
                // loading: keep the form mounted while a failed sign-in re-checks the session.
                <Authenticated
                  key="public"
                  fallback={<Outlet />}
                  loading={<Outlet />}
                >
                  <NavigateToResource resource="overview" />
                </Authenticated>
              }
            >
              <Route path="/login" element={<SignInForm />} />
              <Route path="/setup" element={<Setup />} />
            </Route>
          </Routes>
          <UnsavedChangesNotifier />
          <DocumentTitleHandler handler={documentTitle} />
        </Refine>
        <Toaster />
      </TooltipProvider>
    </BrowserRouter>
  );
}
