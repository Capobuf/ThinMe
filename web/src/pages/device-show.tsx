import {
  type HttpError,
  useCan,
  useCustomMutation,
  useGetIdentity,
  useList,
  useShow,
  useWarnAboutChange,
} from '@refinedev/core';
import { MonitorPlay, MoreHorizontal, RefreshCw } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AdoptDialog } from '@/components/adopt-dialog';
import {
  ConfigFields,
  EditorActions,
  SaveError,
} from '@/components/config-editor';
import { useConfigSave, useConfiguration } from '@/hooks/use-config';
import { FormDialog, MoveDialog } from '@/components/group-dialogs';
import { groupPath } from '@/lib/groups';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  ACTIVITY_TYPE,
  ADOPTABLE,
  ADOPTION,
  adoption,
  agentStatus,
  MANUAL_UPDATE,
  RDP_STATE,
  configState,
  configStateKey,
  rdpError,
  TONE_TEXT,
  updateExclusion,
} from '@/lib/presence';
import { cn } from '@/lib/utils';
import type {
  ActivityRef,
  ActivitySummary,
} from '../../../server/src/activities/activities.types';
import type { ConfigValues } from '../../../server/src/config/config-schema';
import type { GroupSummary } from '../../../server/src/config/config.types';
import {
  type DeviceSummary,
  EDITABLE,
  type Enrollment,
  REMOVABLE,
} from '../../../server/src/devices/devices.types';
import { useAgentPackage } from '../hooks/use-agent-package';
import { useLiveDevices } from '../hooks/use-live-devices';
import type { Identity } from '../providers';
import { ActivityTable, TargetStatus } from './activities';
import { DeviceLogs } from './device-logs';
import {
  type Confirmation,
  ConfirmDialog,
  DateTime,
  LastSeen,
  PresenceLabel,
  RenameDialog,
  StaleNotice,
} from './devices';

const CAPABILITIES: Record<string, string> = {
  adoption: 'Adozione',
  desktop: 'Desktop e autorizzazioni',
  reboot: 'Riavvio',
  shutdown: 'Spegnimento',
  agent_restart: 'Riavvio dell’agent',
  agent_update: 'Aggiornamento remoto dell’agent',
  assist: 'Assistenza remota',
  inventory_refresh: 'Inventario',
  logs_read: 'Log',
};

type Power = 'reboot' | 'shutdown' | 'agent_restart' | 'agent_update';

/**
 * The commands of the "Altre azioni" menu: endpoint, capability and the copy of their confirmation. Aggiorna agent
 * (#50) is for admins only.
 */
const POWER: Record<
  Power,
  {
    path: string;
    menu: string;
    title: string;
    name: string;
    description: string;
    destructive: boolean;
    requested: string;
    outcome: string;
  }
> = {
  reboot: {
    path: 'reboot',
    menu: 'Riavvia',
    title: 'Riavvia',
    name: 'il riavvio',
    description:
      'Il dispositivo si riavvia subito: la sessione dell’account operativo e la connessione RDP si interrompono e il lavoro non salvato va perso.',
    destructive: true,
    requested: 'Riavvio richiesto',
    outcome:
      'L’esito compare nelle attività quando il dispositivo si ricollega dopo il riavvio.',
  },
  shutdown: {
    path: 'shutdown',
    menu: 'Spegni',
    title: 'Spegni',
    name: 'lo spegnimento',
    description:
      'Il dispositivo si spegne subito: la sessione dell’account operativo e la connessione RDP si interrompono e il lavoro non salvato va perso. Si riaccende solo sul posto.',
    destructive: true,
    requested: 'Spegnimento richiesto',
    outcome:
      'L’esito compare nelle attività se l’agent lo conferma prima di spegnersi; un dispositivo offline non prova lo spegnimento.',
  },
  agent_restart: {
    path: 'agent-restart',
    menu: 'Riavvia agent',
    title: 'Riavvia l’agent di',
    name: 'il riavvio dell’agent',
    description:
      'Il servizio ThinMe del dispositivo si riavvia e si ricollega; la sessione dell’account operativo e la connessione RDP continuano.',
    destructive: false,
    requested: 'Riavvio dell’agent richiesto',
    outcome:
      'L’esito compare nelle attività quando l’agent si ricollega con una nuova sessione.',
  },
  agent_update: {
    path: 'agent-update',
    menu: 'Aggiorna agent',
    title: 'Aggiorna l’agent di',
    name: 'l’aggiornamento dell’agent',
    description:
      'L’agent scarica dal server la versione disponibile, ne verifica l’integrità, la installa con APT e si riavvia. La sessione dell’account operativo e la connessione RDP continuano; identità e configurazione restano.',
    destructive: false,
    requested: 'Aggiornamento dell’agent richiesto',
    outcome:
      'L’esito compare nelle attività quando il nuovo agent si ricollega con la versione richiesta.',
  },
};

// Devices with a configuration: approved, being adopted or adopted.
const CONFIGURED: Enrollment[] = [
  'registered',
  'adopting',
  'adopted',
  'failed',
];

const TABS = [
  'summary',
  'hardware',
  'software',
  'configuration',
  'activities',
  'logs',
];

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

/**
 * Device detail (UI.md §5.5): header with presence, place in the tree, profile and the actions the role
 * allows; tabs Riepilogo, Configurazione and Attività, the selected one in `?tab=`.
 */
export function DeviceShow() {
  const live = useLiveDevices();
  const {
    query: { data, isLoading, isError, error, refetch },
  } = useShow<DeviceSummary>();
  const device = data?.data;
  const { data: access } = useCan({ resource: 'devices', action: 'edit' });
  const { data: syncAccess } = useCan({ resource: 'devices', action: 'sync' });
  const { data: powerAccess } = useCan({
    resource: 'devices',
    action: 'power',
  });
  const groups = useList<GroupSummary>({
    resource: 'groups',
    pagination: { mode: 'off' },
  }).result.data;
  const [moving, setMoving] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const [confirming, setConfirming] = useState<Confirmation>();
  // The same rules as the list's row menu (#101).
  const editable =
    !!access?.can && !!device && EDITABLE.includes(device.enrollment);
  const removable =
    !!access?.can && !!device && REMOVABLE.includes(device.enrollment);
  const [power, setPower] = useState<Power | null>(null);
  const available = useAgentPackage();
  const agent = device && agentStatus(device, available);
  const canPower = !!powerAccess?.can && device?.enrollment === 'adopted';
  const sync = useCustomMutation<ActivityRef>();
  const configured = !!device && CONFIGURED.includes(device.enrollment);
  const path = device && groupPath(groups, device.groupId);
  // A pushed entry per tab, so Back returns to the previous tab; an unknown or unavailable tab shows the summary.
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab') ?? 'summary';
  // Logs: diagnostic content for admins and technicians, from agents that can read them.
  const logs =
    !!powerAccess?.can && !!device?.capabilities.includes('logs_read');
  const tab =
    TABS.includes(requested) &&
    (requested !== 'configuration' || configured) &&
    (requested !== 'logs' || logs)
      ? requested
      : 'summary';

  return (
    <ListView>
      <div className="flex flex-col gap-1">
        <ListViewHeader
          title={device?.name ?? 'Dispositivo'}
          actions={
            device && (
              <>
                {syncAccess?.can && device.enrollment === 'adopted' && (
                  <Button
                    variant="outline"
                    disabled={sync.mutation.isPending}
                    onClick={() =>
                      sync.mutate({
                        url: `/api/devices/${device.id}/sync`,
                        method: 'post',
                        values: {},
                        successNotification: {
                          type: 'success',
                          message: 'Sincronizzazione richiesta',
                          description:
                            'L’esito compare nelle attività del dispositivo.',
                        },
                        errorNotification: (error?: HttpError) => ({
                          type: 'error',
                          message: 'Sincronizzazione non avviata',
                          description: error?.message,
                        }),
                      })
                    }
                  >
                    Sincronizza
                  </Button>
                )}
                {(removable || canPower) && (
                  <DropdownMenu>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="outline"
                            size="icon"
                            aria-label="Altre azioni"
                          >
                            <MoreHorizontal aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                      </TooltipTrigger>
                      <TooltipContent>Altre azioni</TooltipContent>
                    </Tooltip>
                    <DropdownMenuContent align="end">
                      {editable && (
                        <>
                          <DropdownMenuItem onSelect={() => setRenaming(true)}>
                            Rinomina…
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setMoving(true)}>
                            Sposta in…
                          </DropdownMenuItem>
                        </>
                      )}
                      {canPower &&
                        (Object.keys(POWER) as Power[])
                          .filter(
                            (type) => type !== 'agent_update' || access?.can,
                          )
                          .map((type) => (
                            <DropdownMenuItem
                              key={type}
                              onSelect={() => setPower(type)}
                            >
                              {POWER[type].menu}
                            </DropdownMenuItem>
                          ))}
                      {removable && (editable || canPower) && (
                        <DropdownMenuSeparator />
                      )}
                      {removable && (
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() =>
                            setConfirming({ device, enrollment: 'removed' })
                          }
                        >
                          Rimuovi dispositivo
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {access?.can && ADOPTABLE.includes(device.enrollment) && (
                  <Button onClick={() => setAdopting(true)}>
                    Configura postazione
                  </Button>
                )}
                <AssistAction device={device} />
              </>
            )
          }
        />
        {device && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <PresenceLabel presence={device.presence} />
            {path && (
              <>
                <span aria-hidden>·</span>
                <Link
                  to={`/devices?group=${device.groupId}`}
                  className="hover:text-foreground hover:underline"
                >
                  {path}
                </Link>
              </>
            )}
            <span aria-hidden>·</span>
            {device.profile ? (
              <Link
                to={`/profiles/${device.profile.id}`}
                className="hover:text-foreground hover:underline"
              >
                Profilo {device.profile.name}
              </Link>
            ) : (
              <span>Senza profilo</span>
            )}
            {device.agentVersion && (
              <>
                <span aria-hidden>·</span>
                <span>Agent {device.agentVersion}</span>
                {agent && (
                  <span className={TONE_TEXT[agent.tone]}>
                    ({agent.label.toLowerCase()})
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </div>
      <StaleNotice live={live} />
      {isError ? (
        <div role="alert" className="rounded-lg border px-4 py-3 text-sm">
          <p className="text-destructive">{error.message}</p>
          <Button
            variant="outline"
            className="mt-3"
            onClick={() => void refetch()}
          >
            Riprova
          </Button>
        </div>
      ) : isLoading || !device ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <Tabs
            value={tab}
            // Automatic activation selects on mousedown and again on focus: two history entries per click.
            activationMode="manual"
            onValueChange={(value) =>
              setParams(value === 'summary' ? {} : { tab: value })
            }
          >
            <TabsList>
              <TabsTrigger value="summary">Riepilogo</TabsTrigger>
              <TabsTrigger value="hardware">Hardware e rete</TabsTrigger>
              <TabsTrigger value="software">Software</TabsTrigger>
              {configured && (
                <TabsTrigger value="configuration">Configurazione</TabsTrigger>
              )}
              <TabsTrigger value="activities">Attività</TabsTrigger>
              {logs && <TabsTrigger value="logs">Log</TabsTrigger>}
            </TabsList>
            <TabsContent value="summary" className="mt-2">
              <Summary device={device} />
            </TabsContent>
            <TabsContent value="hardware" className="mt-2">
              <Inventory device={device} canRefresh={canPower}>
                {(inventory) => (
                  <HardwareNetwork device={device} inv={inventory} />
                )}
              </Inventory>
            </TabsContent>
            <TabsContent value="software" className="mt-2">
              <Inventory device={device} canRefresh={canPower}>
                {(inventory) => <Software device={device} inv={inventory} />}
              </Inventory>
            </TabsContent>
            {configured && (
              <TabsContent value="configuration" className="mt-2">
                <DeviceConfiguration id={device.id} readOnly={!editable} />
              </TabsContent>
            )}
            <TabsContent value="activities" className="mt-2">
              <ActivityTable deviceId={device.id} />
            </TabsContent>
            {logs && (
              <TabsContent value="logs" className="mt-2">
                <DeviceLogs device={device} />
              </TabsContent>
            )}
          </Tabs>
          {adopting && (
            <AdoptDialog
              device={device}
              groups={groups}
              onClose={() => setAdopting(false)}
            />
          )}
          {power && (
            <PowerDialog
              type={power}
              device={device}
              available={available}
              onClose={() => setPower(null)}
            />
          )}
          {renaming && (
            <RenameDialog device={device} onClose={() => setRenaming(false)} />
          )}
          {moving && (
            <MoveDialog
              name={device.name}
              path={`devices/${device.id}/configuration`}
              field="groupId"
              current={device.groupId}
              groups={groups}
              onClose={() => setMoving(false)}
            />
          )}
          <ConfirmDialog
            confirmation={confirming}
            onClose={() => setConfirming(undefined)}
          />
        </>
      )}
    </ListView>
  );
}

/**
 * Assistenza remota, the primary action of an adopted device (UI.md §5.5): opens the session and its viewer, or
 * says why it cannot. The server checks role, device, agent and policy again.
 */
function AssistAction({ device }: { device: DeviceSummary }) {
  const { data: access } = useCan({ resource: 'devices', action: 'assist' });
  const { data: me } = useGetIdentity<Identity>();
  const navigate = useNavigate();
  const { mutate, mutation } = useCustomMutation<ActivityRef>();
  if (!access?.can || device.enrollment !== 'adopted') return null;
  const viewer = `/devices/${device.id}/assist`;
  const { session, mode } = device.assist;
  const unavailable = session
    ? session.state === 'closing'
      ? 'Assistenza in chiusura sul dispositivo'
      : session.operator?.id !== me?.id &&
        `Assistenza in corso: ${session.operator?.name ?? 'altro operatore'}`
    : device.presence !== 'online'
      ? 'Assistenza non disponibile: dispositivo offline'
      : !device.capabilities.includes('assist')
        ? 'Assistenza non disponibile: agent da aggiornare'
        : mode === 'disabled' &&
          'Assistenza disattivata dalla configurazione del dispositivo';
  if (unavailable) {
    return (
      <>
        <span role="status" className="text-sm text-muted-foreground">
          {unavailable}
        </span>
        {/* A failed close is not repeated by itself: the operator sends it again. */}
        {session?.state === 'closing' && device.presence === 'online' && (
          <Button
            variant="outline"
            disabled={mutation.isPending}
            onClick={() =>
              mutate({
                url: `/api/devices/${device.id}/assist/close`,
                method: 'post',
                values: {},
                successNotification: false,
                errorNotification: (error?: HttpError) => ({
                  type: 'error',
                  message: 'Chiusura non inviata',
                  description: error?.message,
                }),
              })
            }
          >
            Riprova chiusura
          </Button>
        )}
      </>
    );
  }
  return (
    <Button
      disabled={mutation.isPending}
      onClick={() =>
        session
          ? void navigate(viewer)
          : mutate(
              {
                url: `/api/devices/${device.id}/assist`,
                method: 'post',
                values: {},
                successNotification: false,
                errorNotification: (error?: HttpError) => ({
                  type: 'error',
                  message: 'Assistenza non avviata',
                  description: error?.message,
                }),
              },
              { onSuccess: () => void navigate(viewer) },
            )
      }
    >
      <MonitorPlay aria-hidden />
      Assistenza remota
    </Button>
  );
}

/**
 * Riavvia, Spegni, Riavvia agent (UI.md §4.5): one device, with what the command interrupts. The server checks
 * the same conditions again; the outcome arrives in the activities through SSE.
 */
function PowerDialog({
  type,
  device,
  available,
  onClose,
}: {
  type: Power;
  device: DeviceSummary;
  /** The agent version the server offers (Aggiorna agent). */
  available?: string;
  onClose: () => void;
}) {
  const copy = POWER[type];
  const { mutate, mutation } = useCustomMutation<ActivityRef>();
  const update = type === 'agent_update' && updateExclusion(device, available);
  const blocker =
    device.presence !== 'online'
      ? `Il dispositivo è offline: ${copy.name} parte solo con il dispositivo collegato.`
      : type === 'agent_update'
        ? update && `Aggiornamento non disponibile: ${update}.`
        : !device.capabilities.includes(type) &&
          `L’agent di questo dispositivo non supporta ${copy.name}: va aggiornato.`;
  return (
    <FormDialog
      title={`${copy.title} ${device.name}`}
      description={copy.description}
      action={copy.menu}
      destructive={copy.destructive}
      pending={mutation.isPending}
      disabled={!!blocker}
      error={mutation.error as HttpError | null}
      onSubmit={() =>
        mutate(
          {
            url: `/api/devices/${device.id}/${copy.path}`,
            method: 'post',
            values: {},
            successNotification: {
              type: 'success',
              message: copy.requested,
              description: copy.outcome,
            },
            errorNotification: false,
          },
          { onSuccess: onClose },
        )
      }
      onClose={onClose}
    >
      {type === 'agent_update' && !blocker && (
        <p className="text-sm">
          Agent {device.agentVersion} → {available}
        </p>
      )}
      {blocker && <p className="text-sm text-destructive">{blocker}</p>}
      {type === 'agent_update' &&
        !device.capabilities.includes('agent_update') && (
          <p className="text-sm text-muted-foreground">{MANUAL_UPDATE}</p>
        )}
    </FormDialog>
  );
}

/** Riepilogo: state and identity with the RDP session, configuration state, latest activities. */
function Summary({ device }: { device: DeviceSummary }) {
  const adopted = device.enrollment === 'adopted';
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Card size="sm">
        <CardHeader>
          <CardTitle>Stato e identità</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2">
            <Item label="Ultimo contatto">
              <LastSeen device={device} />
            </Item>
            <Item label="Adozione">
              <span
                className={cn(
                  device.enrollment === 'failed' && 'text-destructive',
                )}
              >
                {ADOPTION[adoption(device.enrollment)].label}
                {/* The preparation, until it is done; then "Sul dispositivo" below. */}
                {!adopted &&
                  configStateKey(device) &&
                  ` · ${configState(device)}`}
              </span>
            </Item>
            {adopted && (
              <Item label="Sessione RDP">
                <RdpSession device={device} />
              </Item>
            )}
            <Item label="Hostname">{device.hostname ?? '—'}</Item>
            <Item label="IP">{device.addresses.join(', ') || '—'}</Item>
            <Item label="Sistema operativo">{device.osName ?? '—'}</Item>
          </dl>
          <Separator />
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 text-xs">
            <Item label="Funzioni dell'agent">
              {device.capabilities
                .map((capability) => CAPABILITIES[capability] ?? capability)
                .join(', ') || 'Nessuna funzione aggiuntiva'}
            </Item>
            <Item label="Identificativo">
              <span className="font-mono">{device.id}</span>
            </Item>
            <Item label="Richiesta">
              <DateTime value={device.createdAt} />
            </Item>
            {device.replacesId && (
              <Item label="Sostituisce">
                <Link
                  to={`/devices/${device.replacesId}`}
                  className="underline-offset-4 hover:underline"
                >
                  Installazione precedente
                </Link>
              </Item>
            )}
          </dl>
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Configurazione</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2">
            <Item label="Desiderata">
              {device.desiredRevision === 0
                ? 'Nessuna'
                : `Revisione ${device.desiredRevision}` +
                  (device.profile ? '' : ' (ultima valida, senza profilo)')}
            </Item>
            {adopted && (
              <Item label="Sul dispositivo">
                {configState(device)} · ricevuta revisione{' '}
                {device.receivedRevision}, applicata revisione{' '}
                {device.appliedRevision}
                {device.pendingLogout &&
                  '. La sessione dell’account operativo riceve le modifiche al prossimo accesso: con l’accesso automatico, dopo il riavvio.'}
              </Item>
            )}
            {device.configError && (
              <Item label="Ultimo errore">
                <span className="text-destructive">{device.configError}</span>
              </Item>
            )}
          </dl>
        </CardContent>
      </Card>
      <RecentActivities deviceId={device.id} />
    </div>
  );
}

/**
 * The operativo's RDP session as the agent last reported it (SPEC §04): state, the configuration not yet
 * used by a running client, restarts and the latest FreeRDP error. Offline devices show the last known state.
 */
function RdpSession({ device }: { device: DeviceSummary }) {
  const { rdp } = device;
  if (!rdp) {
    return (
      <span className="text-muted-foreground">Nessuno stato ricevuto</span>
    );
  }
  const failing = rdp.state === 'disconnected' || rdp.state === 'paused';
  return (
    <div className="flex flex-col gap-1">
      <span className={cn(failing && 'text-destructive')}>
        {device.presence !== 'online' && 'Ultimo stato noto: '}
        {RDP_STATE[rdp.state]} · dal <DateTime value={rdp.since} />
      </span>
      {rdp.pendingRestart && (
        <span className="text-muted-foreground">
          La configurazione applicata vale dal prossimo avvio del client RDP.
        </span>
      )}
      {rdp.lastError && (
        <span className="text-muted-foreground">
          Ultimo errore: {rdpError(rdp.lastError.code)} ·{' '}
          <DateTime value={rdp.lastError.at} />
        </span>
      )}
      {rdp.restarts > 0 && (
        <span className="text-muted-foreground">
          Avvii ripetuti del client dall’accesso: {rdp.restarts}
        </span>
      )}
    </div>
  );
}

const size = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });
// Binary units, as Ubuntu's own tools (lsblk, free -h) show them.
const gib = (bytes: number) => `${size.format(bytes / 2 ** 30)} GiB`;

function duration(from: string, to: string): string {
  const minutes = Math.max(
    0,
    Math.floor((Date.parse(to) - Date.parse(from)) / 60_000),
  );
  const [d, h, m] = [
    Math.floor(minutes / 1440),
    Math.floor(minutes / 60) % 24,
    minutes % 60,
  ];
  return d > 0 ? `${d} g ${h} h` : h > 0 ? `${h} h ${m} min` : `${m} min`;
}

const INTERFACE_STATE: Record<string, string> = {
  up: 'Attiva',
  down: 'Non attiva',
  dormant: 'In attesa',
  lowerlayerdown: 'Non collegata',
  unknown: 'Sconosciuto',
};

function NotDetected() {
  return <span className="text-muted-foreground">Non rilevato</span>;
}

type InventorySnapshot = NonNullable<DeviceSummary['inventory']>;

/**
 * Hardware e rete and Software (SPEC §07.3): the latest snapshot the agent sent, at connection or on Aggiorna
 * inventario, with the time it arrived. Fields the device did not report stay "Non rilevato"; nothing is live or
 * kept as history.
 */
function Inventory({
  device,
  canRefresh,
  children,
}: {
  device: DeviceSummary;
  canRefresh: boolean;
  children: (inventory: InventorySnapshot) => ReactNode;
}) {
  const { inventory: inv } = device;
  const { mutate, mutation } = useCustomMutation<ActivityRef>();
  const supported = device.capabilities.includes('inventory_refresh');
  const online = device.presence === 'online';
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground">
          {inv ? (
            <>
              Ultima rilevazione <DateTime value={inv.receivedAt} />
              {!online && ' · dati non attuali: il dispositivo è offline'}
            </>
          ) : supported ? (
            'Nessun inventario ricevuto.'
          ) : (
            'Nessun inventario: l’agent di questo dispositivo va aggiornato.'
          )}
        </span>
        {canRefresh && supported && (
          <Button
            variant="outline"
            disabled={!online || mutation.isPending}
            title={online ? undefined : 'Il dispositivo è offline.'}
            onClick={() =>
              mutate({
                url: `/api/devices/${device.id}/inventory-refresh`,
                method: 'post',
                values: {},
                successNotification: {
                  type: 'success',
                  message: 'Aggiornamento dell’inventario richiesto',
                  description: 'I dati si aggiornano quando l’agent risponde.',
                },
                errorNotification: (error?: HttpError) => ({
                  type: 'error',
                  message: 'Aggiornamento non avviato',
                  description: error?.message,
                }),
              })
            }
          >
            <RefreshCw aria-hidden />
            Aggiorna inventario
          </Button>
        )}
      </div>
      {inv && children(inv)}
    </div>
  );
}

function HardwareNetwork({
  device,
  inv,
}: {
  device: DeviceSummary;
  inv: InventorySnapshot;
}) {
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Card size="sm">
        <CardHeader>
          <CardTitle>Riepilogo</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2">
            <Item label="CPU">
              {inv.cpuModel ?? <NotDetected />}
              {(inv.cpuCores ?? inv.cpuThreads) !== null && (
                <span className="text-muted-foreground">
                  {' · '}
                  {[
                    inv.cpuCores !== null && `${inv.cpuCores} core`,
                    inv.cpuThreads !== null && `${inv.cpuThreads} thread`,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              )}
            </Item>
            <Item label="RAM">
              {inv.memoryBytes !== null ? (
                gib(inv.memoryBytes)
              ) : (
                <NotDetected />
              )}
            </Item>
            <Item label="Disco di sistema">
              {inv.rootFilesystem ? (
                `${gib(inv.rootFilesystem.availableBytes)} liberi su ${gib(inv.rootFilesystem.sizeBytes)}`
              ) : (
                <NotDetected />
              )}
            </Item>
            <Item label="Dischi">
              {inv.disks === null ? (
                <NotDetected />
              ) : inv.disks.length === 0 ? (
                'Nessuno'
              ) : (
                <ul>
                  {inv.disks.map((disk) => (
                    <li key={disk.name}>
                      {disk.name} · {gib(disk.sizeBytes)}
                      <span className="text-muted-foreground">
                        {[
                          disk.model,
                          disk.rotational === null
                            ? null
                            : disk.rotational
                              ? 'HDD'
                              : 'SSD',
                          disk.transport?.toUpperCase(),
                        ]
                          .filter(Boolean)
                          .map((part) => ` · ${part}`)
                          .join('')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Item>
            <Item label="Uptime">
              {inv.bootedAt ? (
                <>
                  {duration(inv.bootedAt, inv.receivedAt)}
                  <span className="text-muted-foreground">
                    {' · avvio '}
                    <DateTime value={inv.bootedAt} />
                  </span>
                </>
              ) : (
                <NotDetected />
              )}
            </Item>
          </dl>
        </CardContent>
      </Card>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Identificazione</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2">
            <Item label="Produttore">{inv.vendor ?? <NotDetected />}</Item>
            <Item label="Modello">{inv.model ?? <NotDetected />}</Item>
            <Item label="Numero di serie">{inv.serial ?? <NotDetected />}</Item>
            <Item label="Hostname">{device.hostname ?? '—'}</Item>
            <Item label="Sistema operativo">{device.osName ?? '—'}</Item>
            <Item label="Kernel">{inv.kernel ?? <NotDetected />}</Item>
          </dl>
        </CardContent>
      </Card>
      <Card size="sm" className="xl:col-span-2">
        <CardHeader>
          <CardTitle>Rete</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {inv.interfaces === null ? (
            <NotDetected />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Interfaccia</TableHead>
                  <TableHead>Stato</TableHead>
                  <TableHead>Indirizzi</TableHead>
                  <TableHead>MAC</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {inv.interfaces.map((iface) => (
                  <TableRow key={iface.name}>
                    <TableCell className="font-medium">{iface.name}</TableCell>
                    <TableCell>
                      {iface.state === null ? (
                        <NotDetected />
                      ) : (
                        (INTERFACE_STATE[iface.state] ?? iface.state)
                      )}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {iface.addresses.join(', ') || '—'}
                    </TableCell>
                    <TableCell className="font-mono">
                      {iface.mac ?? '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2">
            <Item label="Gateway">{inv.gateway ?? <NotDetected />}</Item>
            <Item label="DNS">
              {inv.dns === null ? (
                <NotDetected />
              ) : (
                inv.dns.join(', ') || 'Nessuno'
              )}
            </Item>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}

/** Labels of the managed packages the agent reports (agent: managedPackages). */
const PACKAGES: Record<string, string> = {
  remmina: 'Remmina',
  'remmina-plugin-rdp': 'Plugin RDP di Remmina',
  'libfreerdp3-3': 'FreeRDP',
  'gnome-remote-desktop': 'GNOME Remote Desktop',
  'gnome-shell': 'GNOME Shell',
  'google-chrome-stable': 'Google Chrome',
  zoom: 'Zoom',
};

/** Installed versions of the components ThinMe runs or configures; the agent's from its hello. */
function Software({
  device,
  inv,
}: {
  device: DeviceSummary;
  inv: InventorySnapshot;
}) {
  const rows = [
    { name: 'thinme-agent', version: device.agentVersion },
    ...(inv.software ?? []),
  ];
  return (
    <Card size="sm">
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Componente</TableHead>
              <TableHead>Pacchetto</TableHead>
              <TableHead>Versione</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ name, version }) => (
              <TableRow key={name}>
                <TableCell className="font-medium">
                  {name === 'thinme-agent'
                    ? 'Agent ThinMe'
                    : (PACKAGES[name] ?? name)}
                </TableCell>
                <TableCell className="font-mono text-muted-foreground">
                  {name}
                </TableCell>
                <TableCell>
                  {version ?? (
                    <span className="text-muted-foreground">
                      Non installato
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {!inv.software && (
              <TableRow>
                <TableCell colSpan={3}>
                  <NotDetected />
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** This device's latest commands with their real outcome, live through SSE (UI.md §4.7). */
function RecentActivities({ deviceId }: { deviceId: string }) {
  const { result, query } = useList<ActivitySummary>({
    resource: 'activities',
    filters: [{ field: 'deviceId', operator: 'eq', value: deviceId }],
    pagination: { pageSize: 5 },
  });
  return (
    <Card size="sm" className="xl:col-span-2">
      <CardHeader>
        <CardTitle>Attività recenti</CardTitle>
        {result.data.length > 0 && (
          <CardAction>
            <Button variant="link" size="sm" className="h-auto p-0" asChild>
              <Link to="?tab=activities">Tutte le attività</Link>
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {query.isError ? (
          <p role="alert" className="text-destructive">
            {query.error.message}
          </p>
        ) : query.isLoading ? (
          <Skeleton className="h-24" />
        ) : result.data.length === 0 ? (
          <p className="text-muted-foreground">Nessuna attività.</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {result.data.map((activity) => {
              const target = activity.targets.find(
                (t) => t.device.id === deviceId,
              )!;
              return (
                <li
                  key={activity.id}
                  className="grid grid-cols-[22rem_1fr] gap-4 py-2 first:pt-0 last:pb-0"
                >
                  <div className="flex flex-col">
                    <span className="font-medium">
                      {ACTIVITY_TYPE[activity.type]}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      <DateTime value={activity.createdAt} /> ·{' '}
                      {activity.actor?.name ?? 'Sistema'}
                      {target.revision !== null &&
                        ` · revisione ${target.revision}`}
                    </span>
                  </div>
                  <TargetStatus target={target} />
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** The shared editor in override mode (UI.md §5.9): effective values, origins, this device's overrides. */
function DeviceConfiguration({
  id,
  readOnly,
}: {
  id: string;
  readOnly: boolean;
}) {
  const configuration = useConfiguration(`devices/${id}`);
  // Undefined until the first edit: the saved overrides are shown, also when they change elsewhere.
  const [draft, setDraft] = useState<ConfigValues>();
  const { save, pending, error, reset, dialog } = useConfigSave(
    `devices/${id}/configuration`,
    () => setDraft(undefined),
  );
  const { setWarnWhen } = useWarnAboutChange();
  useEffect(() => {
    setWarnWhen(!!draft);
    return () => setWarnWhen(false);
  }, [draft, setWarnWhen]);

  return (
    <section className="flex flex-col gap-6">
      {configuration.error ? (
        <SaveError error={configuration.error} />
      ) : !configuration.data ? (
        <Skeleton className="h-48" />
      ) : (
        <>
          <ConfigFields
            values={draft ?? configuration.data.overrides}
            onChange={setDraft}
            inherited={configuration.data.inherited}
            own="questo dispositivo"
            errors={error?.errors as Record<string, string[]> | undefined}
            readOnly={readOnly}
          />
          {!readOnly && (
            <EditorActions dirty={!!draft} error={error}>
              <Button
                variant="outline"
                disabled={!draft}
                onClick={() => {
                  reset();
                  setDraft(undefined);
                }}
              >
                Annulla
              </Button>
              <Button
                disabled={!draft || pending}
                onClick={() => void save({ overrides: draft })}
              >
                Salva
              </Button>
            </EditorActions>
          )}
          {dialog}
        </>
      )}
    </section>
  );
}
