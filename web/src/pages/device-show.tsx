import { useCan, useList, useShow, useWarnAboutChange } from '@refinedev/core';
import { type ReactNode, useEffect, useState } from 'react';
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
import { ENROLLMENT } from '@/lib/presence';
import type { ConfigValues } from '../../../server/src/config/config-schema';
import type { GroupSummary } from '../../../server/src/config/config.types';
import type { DeviceSummary } from '../../../server/src/devices/devices.types';
import { useLiveDevices } from '../hooks/use-live-devices';
import { DateTime, LastSeen, PresenceLabel, StaleNotice } from './devices';

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** Device detail (UI.md §5.5): identity, OS and agent, place in the tree and configuration. */
export function DeviceShow() {
  const live = useLiveDevices();
  const {
    query: { data, isLoading, isError, error, refetch },
  } = useShow<DeviceSummary>();
  const device = data?.data;
  const { data: access } = useCan({ resource: 'devices', action: 'edit' });
  const groups = useList<GroupSummary>({
    resource: 'groups',
    pagination: { mode: 'off' },
  }).result.data;
  const [moving, setMoving] = useState(false);
  const managed = device?.enrollment === 'registered';

  return (
    <ListView>
      <ListViewHeader
        title={device?.name ?? 'Dispositivo'}
        actions={
          device &&
          access?.can && (
            <Button variant="outline" onClick={() => setMoving(true)}>
              Sposta
            </Button>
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
            <Item label="Adozione">{ENROLLMENT[device.enrollment]}</Item>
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
            <Item label="Hostname">{device.hostname ?? '—'}</Item>
            <Item label="IP">{device.addresses.join(', ') || '—'}</Item>
            <Item label="Sistema operativo">{device.osName ?? '—'}</Item>
            <Item label="Versione agent">{device.agentVersion ?? '—'}</Item>
            <Item label="Funzioni dell'agent">
              {device.capabilities.join(', ') || 'Nessuna funzione aggiuntiva'}
            </Item>
            <Item label="Identificativo">
              <span className="font-mono text-xs">{device.id}</span>
            </Item>
            <Item label="Richiesta">
              <DateTime value={device.createdAt} />
            </Item>
          </dl>
          {managed && (
            <DeviceConfiguration id={device.id} readOnly={!access?.can} />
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
