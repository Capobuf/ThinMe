import { useList } from '@refinedev/core';
import { Link } from 'react-router';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { PRESENCE } from '@/lib/presence';
import { cn } from '@/lib/utils';
import type {
  DeviceSummary,
  Presence,
} from '../../../server/src/devices/devices.types';
import { useLiveDevices } from '../hooks/use-live-devices';
import { StaleNotice } from './devices';

const COUNTERS: Presence[] = ['online', 'offline', 'unknown'];

/**
 * Landing page (UI.md §5.2): only counters the server can already back, for registered devices.
 * Adoption, configuration and the problem queue arrive with their slices.
 */
export function Overview() {
  const live = useLiveDevices();
  const {
    query: { isLoading, isError, error, refetch },
    result: { data },
  } = useList<DeviceSummary>({
    resource: 'devices',
    pagination: { mode: 'off' },
  });
  // Pending requests and revoked devices are not part of the fleet.
  const devices = data.filter((device) => device.enrollment === 'registered');

  return (
    <ListView>
      <ListViewHeader title="Panoramica" />
      <StaleNotice live={live} />
      {isError ? (
        <div role="alert" className="rounded-lg border px-4 py-3 text-sm">
          <p className="text-destructive">
            Impossibile caricare i dispositivi.
          </p>
          <p className="text-muted-foreground">{error.message}</p>
          <Button
            variant="outline"
            className="mt-3"
            onClick={() => void refetch()}
          >
            Riprova
          </Button>
        </div>
      ) : !isLoading && devices.length === 0 ? (
        <div className="rounded-lg border px-4 py-10 text-center text-sm text-muted-foreground">
          Nessun dispositivo registrato. Aggiungine uno da{' '}
          <Link to="/devices" className="underline">
            Dispositivi
          </Link>
          .
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-3">
          {COUNTERS.map((presence) => {
            const { label, icon: Icon, className } = PRESENCE[presence];
            return (
              <Link
                key={presence}
                to="/devices"
                className="rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <Card className="transition-colors hover:bg-muted/50">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-sm font-medium">
                      <Icon aria-hidden className={cn('size-4', className)} />
                      {label}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="text-2xl font-semibold tabular-nums">
                    {isLoading ? (
                      <Skeleton className="h-8 w-12" />
                    ) : (
                      devices.filter((device) => device.presence === presence)
                        .length
                    )}
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </ListView>
  );
}
