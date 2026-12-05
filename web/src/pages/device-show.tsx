import {
  type HttpError,
  useCan,
  useCustomMutation,
  useList,
  useShow,
  useWarnAboutChange,
} from '@refinedev/core';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { AdoptDialog } from '@/components/adopt-dialog';
import { ConfigFields, SaveError } from '@/components/config-editor';
import { useConfigSave, useConfiguration } from '@/hooks/use-config';
import { MoveDialog } from '@/components/group-dialogs';
import { groupPath } from '@/lib/groups';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  ACTIVITY_TYPE,
  ADOPTABLE,
  ENROLLMENT,
  RDP_STATE,
  configState,
  rdpError,
} from '@/lib/presence';
import { cn } from '@/lib/utils';
import type {
  ActivityRef,
  ActivitySummary,
} from '../../../server/src/activities/activities.types';
import type { ConfigValues } from '../../../server/src/config/config-schema';
import type { GroupSummary } from '../../../server/src/config/config.types';
import type {
  DeviceSummary,
  Enrollment,
} from '../../../server/src/devices/devices.types';
import { useLiveDevices } from '../hooks/use-live-devices';
import { TargetStatus } from './activities';
import { DateTime, LastSeen, PresenceLabel, StaleNotice } from './devices';

const CAPABILITIES: Record<string, string> = {
  adoption: 'Adozione',
  desktop: 'Desktop e autorizzazioni',
};

// Devices with a configuration: approved, being adopted or adopted.
const CONFIGURED: Enrollment[] = [
  'registered',
  'adopting',
  'adopted',
  'failed',
];

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/**
 * Device detail (UI.md §5.5): identity, OS and agent, place in the tree, lifecycle and configuration
 * state (desired, received, applied), recent activities.
 */
export function DeviceShow() {
  const live = useLiveDevices();
  const {
    query: { data, isLoading, isError, error, refetch },
  } = useShow<DeviceSummary>();
  const device = data?.data;
  const { data: access } = useCan({ resource: 'devices', action: 'edit' });
  const { data: syncAccess } = useCan({ resource: 'devices', action: 'sync' });
  const groups = useList<GroupSummary>({
    resource: 'groups',
    pagination: { mode: 'off' },
  }).result.data;
  const [moving, setMoving] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const sync = useCustomMutation<ActivityRef>();
  const configured = !!device && CONFIGURED.includes(device.enrollment);

  return (
    <ListView>
      <ListViewHeader
        title={device?.name ?? 'Dispositivo'}
        actions={
          device && (
            <div className="flex gap-2">
              {access?.can && ADOPTABLE.includes(device.enrollment) && (
                <Button onClick={() => setAdopting(true)}>Adotta</Button>
              )}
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
              {access?.can && (
                <Button variant="outline" onClick={() => setMoving(true)}>
                  Sposta
                </Button>
              )}
            </div>
          )
        }
      />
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
        <Skeleton className="h-64 max-w-2xl" />
      ) : (
        <>
          <dl className="grid max-w-2xl grid-cols-[12rem_1fr] gap-x-6 gap-y-3 text-sm">
            <Item label="Stato">
              <PresenceLabel presence={device.presence} />
            </Item>
            <Item label="Ultimo contatto">
              <LastSeen device={device} />
            </Item>
            <Item label="Adozione">
              <span
                className={cn(
                  device.enrollment === 'failed' && 'text-destructive',
                )}
              >
                {ENROLLMENT[device.enrollment]}
              </span>
            </Item>
            <Item label="Gruppo">
              {groupPath(groups, device.groupId) || '—'}
            </Item>
            <Item label="Profilo">
              {device.profile?.name ?? 'Senza profilo'}
            </Item>
            <Item label="Configurazione desiderata">
              {device.desiredRevision === 0
                ? 'Nessuna'
                : `Revisione ${device.desiredRevision}` +
                  (device.profile ? '' : ' (ultima valida, senza profilo)')}
            </Item>
            {device.enrollment === 'adopted' && (
              <Item label="Sul dispositivo">
                {configState(device)} · ricevuta revisione{' '}
                {device.receivedRevision}, applicata revisione{' '}
                {device.appliedRevision}
                {device.pendingLogout &&
                  '. La sessione dell’account operativo riceve le modifiche al prossimo accesso: con l’accesso automatico, dopo il riavvio.'}
              </Item>
            )}
            {device.enrollment === 'adopted' && (
              <Item label="Sessione RDP">
                <RdpSession device={device} />
              </Item>
            )}
            {device.configError && (
              <Item label="Ultimo errore">
                <span className="text-destructive">{device.configError}</span>
              </Item>
            )}
            <Item label="Hostname">{device.hostname ?? '—'}</Item>
            <Item label="IP">{device.addresses.join(', ') || '—'}</Item>
            <Item label="Sistema operativo">{device.osName ?? '—'}</Item>
            <Item label="Versione agent">{device.agentVersion ?? '—'}</Item>
            <Item label="Funzioni dell'agent">
              {device.capabilities
                .map((capability) => CAPABILITIES[capability] ?? capability)
                .join(', ') || 'Nessuna funzione aggiuntiva'}
            </Item>
            <Item label="Identificativo">
              <span className="font-mono text-xs">{device.id}</span>
            </Item>
            <Item label="Richiesta">
              <DateTime value={device.createdAt} />
            </Item>
          </dl>
          {configured && <RecentActivities deviceId={device.id} />}
          {configured && (
            <DeviceConfiguration id={device.id} readOnly={!access?.can} />
          )}
          {adopting && (
            <AdoptDialog
              device={device}
              groups={groups}
              onClose={() => setAdopting(false)}
            />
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
        </>
      )}
    </ListView>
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

/** This device's latest commands with their real outcome, live through SSE (UI.md §4.7). */
function RecentActivities({ deviceId }: { deviceId: string }) {
  const { result, query } = useList<ActivitySummary>({
    resource: 'activities',
    filters: [{ field: 'deviceId', operator: 'eq', value: deviceId }],
    pagination: { pageSize: 5 },
  });
  return (
    <section className="flex max-w-2xl flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Attività recenti</h2>
        {result.data.length > 0 && (
          <Button variant="link" asChild>
            <Link to={`/activities?device=${deviceId}`}>Tutte le attività</Link>
          </Button>
        )}
      </div>
      {query.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {query.error.message}
        </p>
      ) : query.isLoading ? (
        <Skeleton className="h-24" />
      ) : result.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nessuna attività.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-md border text-sm">
          {result.data.map((activity) => {
            const target = activity.targets.find(
              (t) => t.device.id === deviceId,
            )!;
            return (
              <li
                key={activity.id}
                className="grid grid-cols-[18rem_1fr] gap-4 px-4 py-3"
              >
                <div className="flex flex-col">
                  <span className="font-medium">
                    {ACTIVITY_TYPE[activity.type]}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    <DateTime value={activity.createdAt} /> ·{' '}
                    {activity.actor?.name ?? 'Sistema'} · revisione{' '}
                    {target.revision}
                  </span>
                </div>
                <TargetStatus target={target} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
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
    <section className="flex max-w-xl flex-col gap-4">
      <h2 className="text-lg font-semibold">Configurazione</h2>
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
          <SaveError error={error} />
          {draft && (
            <div className="flex gap-2">
              <Button
                disabled={pending}
                onClick={() => void save({ overrides: draft })}
              >
                Salva
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  reset();
                  setDraft(undefined);
                }}
              >
                Annulla
              </Button>
            </div>
          )}
          {dialog}
        </>
      )}
    </section>
  );
}
