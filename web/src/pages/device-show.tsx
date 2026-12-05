import { useShow } from '@refinedev/core';
import type { ReactNode } from 'react';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ENROLLMENT } from '@/lib/presence';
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

/** Minimal device detail (UI.md §5.5, slice 02): identity, OS and agent; the full page comes later. */
export function DeviceShow() {
  const live = useLiveDevices();
  const {
    query: { data, isLoading, isError, error, refetch },
  } = useShow<DeviceSummary>();
  const device = data?.data;

  return (
    <ListView>
      <ListViewHeader title={device?.name ?? 'Dispositivo'} />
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
        <dl className="grid max-w-2xl grid-cols-[12rem_1fr] gap-x-6 gap-y-3 text-sm">
          <Item label="Stato">
            <PresenceLabel presence={device.presence} />
          </Item>
          <Item label="Ultimo contatto">
            <LastSeen device={device} />
          </Item>
          <Item label="Adozione">{ENROLLMENT[device.enrollment]}</Item>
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
      )}
    </ListView>
  );
}
