import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CircleCheck,
  CircleHelp,
  CircleMinus,
  LogOut,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { SessionUser } from '../../server/src/auth/auth.types';
import type {
  DeviceSummary,
  Presence,
} from '../../server/src/devices/devices.types';
import { api } from './api';

const PRESENCE: Record<
  Presence,
  { label: string; icon: LucideIcon; className?: string }
> = {
  online: { label: 'Online', icon: CircleCheck },
  offline: {
    label: 'Offline',
    icon: CircleMinus,
    className: 'text-muted-foreground',
  },
  unknown: {
    label: 'Sconosciuto',
    icon: CircleHelp,
    className: 'text-muted-foreground',
  },
};

const dateTime = new Intl.DateTimeFormat('it-IT', {
  dateStyle: 'short',
  timeStyle: 'medium',
});

// The server sends a keepalive every 10 s; a proxy or a dropped network can keep a dead stream open.
const SILENT_STREAM_MS = 25_000;

/** Keeps the device list current through the server's event stream; false while the stream is down. */
function useLiveDevices(): boolean {
  const queryClient = useQueryClient();
  const [live, setLive] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const events = new EventSource('/api/events');
    let retry: ReturnType<typeof setTimeout> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const reopen = (delayMs: number) => {
      events.close();
      setLive(false);
      retry = setTimeout(() => setAttempt((n) => n + 1), delayMs);
    };
    const alive = () => {
      clearTimeout(silence);
      silence = setTimeout(() => reopen(0), SILENT_STREAM_MS);
    };
    const refresh = () =>
      void queryClient.invalidateQueries({ queryKey: ['devices'] });
    events.onopen = () => {
      setLive(true);
      alive();
      refresh(); // changes missed while disconnected
    };
    events.onerror = () => {
      setLive(false);
      // The browser does not retry a refused stream: check the session, then reopen it.
      if (events.readyState === EventSource.CLOSED) {
        void queryClient.invalidateQueries({ queryKey: ['me'] });
        reopen(5_000);
      }
    };
    events.addEventListener('keepalive', alive);
    events.addEventListener('device.changed', () => {
      alive();
      refresh();
    });
    return () => {
      events.close();
      clearTimeout(retry);
      clearTimeout(silence);
    };
  }, [queryClient, attempt]);

  return live;
}

function PresenceLabel({ presence }: { presence: Presence }) {
  const { label, icon: Icon, className } = PRESENCE[presence];
  return (
    <span className={`flex items-center gap-1.5 ${className ?? ''}`}>
      <Icon aria-hidden className="size-4" />
      {label}
    </span>
  );
}

export function Devices({ user }: { user: SessionUser }) {
  const queryClient = useQueryClient();
  const live = useLiveDevices();
  const devices = useQuery({
    queryKey: ['devices'],
    queryFn: () => api<DeviceSummary[]>('/devices'),
    retry: false,
  });
  const logout = useMutation({
    mutationFn: () => api<void>('/auth/logout', { method: 'POST' }),
    // Also on failure: a 401 shows the login, an unreachable server its error page.
    onSettled: () => queryClient.resetQueries(),
  });

  return (
    <div className="min-h-svh bg-background text-sm text-foreground">
      <header className="flex h-12 items-center justify-between border-b px-6">
        <span className="font-semibold">ThinMe</span>
        <div className="flex items-center gap-3">
          <span className="text-muted-foreground">{user.displayName}</span>
          <Button
            variant="ghost"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
          >
            <LogOut aria-hidden />
            Esci
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-6">
        <h1 className="text-2xl font-semibold">Dispositivi</h1>
        {!live && (
          <p role="status" className="mt-4 rounded-lg border px-4 py-3">
            Aggiornamento in tempo reale interrotto: lo stato mostrato potrebbe
            non essere attuale. Riconnessione in corso…
          </p>
        )}
        {devices.isError && (
          <div
            role="alert"
            className="mt-4 flex items-center justify-between rounded-lg border px-4 py-3"
          >
            <span>
              <span className="text-destructive">
                Impossibile caricare i dispositivi.
              </span>{' '}
              <span className="text-muted-foreground">
                {devices.error.message}
              </span>
            </span>
            <Button variant="outline" onClick={() => void devices.refetch()}>
              Riprova
            </Button>
          </div>
        )}
        <div className="mt-6 rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-4">Nome</TableHead>
                <TableHead>Stato</TableHead>
                <TableHead>Ultimo cambio di stato</TableHead>
                <TableHead>Versione agent</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {devices.isPending &&
                [0, 1, 2].map((row) => (
                  <TableRow key={row}>
                    <TableCell colSpan={4} className="px-4">
                      <Skeleton className="h-5 w-full" />
                    </TableCell>
                  </TableRow>
                ))}
              {devices.data?.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={4}
                    className="px-4 py-8 text-center text-muted-foreground"
                  >
                    Nessun dispositivo registrato. I dispositivi si registrano
                    dall'host con il comando indicato nel README.
                  </TableCell>
                </TableRow>
              )}
              {devices.data?.map((device) => (
                <TableRow key={device.id}>
                  <TableCell className="px-4 font-medium">
                    {device.name}
                  </TableCell>
                  <TableCell>
                    <PresenceLabel presence={device.presence} />
                  </TableCell>
                  <TableCell>
                    <time dateTime={device.presenceChangedAt}>
                      {dateTime.format(new Date(device.presenceChangedAt))}
                    </time>
                  </TableCell>
                  <TableCell>{device.agentVersion ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </main>
    </div>
  );
}
