import { type HttpError, useCustomMutation, useOne } from '@refinedev/core';
import { Check, Copy, RefreshCw } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import type {
  ActivityRef,
  TargetState,
} from '../../../server/src/activities/activities.types';
import type {
  DeviceLogsSummary,
  DeviceSummary,
  LogEntry,
} from '../../../server/src/devices/devices.types';
import { DateTime } from './devices';

const OPEN: TargetState[] = ['queued', 'dispatched', 'accepted', 'running'];
// The agent sends new events for 5 minutes after a logs.follow: renew it before, on this browser's own clock.
const RENEW_MS = 4.5 * 60_000;
// Syslog priorities as journald records them.
const LEVEL: {
  label: string;
  variant?: 'destructive';
  className?: string;
}[] = [
  { label: 'CRITICO', variant: 'destructive' },
  { label: 'CRITICO', variant: 'destructive' },
  { label: 'CRITICO', variant: 'destructive' },
  { label: 'ERRORE', variant: 'destructive' },
  { label: 'AVVISO', className: 'border-warning/40 text-warning' },
  { label: 'NOTA' },
  { label: 'INFO' },
  { label: 'DEBUG', className: 'text-muted-foreground' },
];
const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const stamp = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
};
const line = (e: LogEntry) =>
  [
    stamp(e.time),
    e.priority === undefined ? '' : LEVEL[e.priority]!.label,
    e.source,
    e.message,
  ].join('\t');

/**
 * Log (issue #41): the agent service's journal as the agent exports it (known events, redacted), oldest first.
 * With Segui, while this tab is open, the device sends its new events and the list stays at the newest; without it,
 * the list stays as it is and Aggiorna reads it again. Admins and technicians only; no history is kept.
 */
export function DeviceLogs({ device }: { device: DeviceSummary }) {
  // Under the devices resource so the console's device events refresh it.
  const { query } = useOne<DeviceLogsSummary>({
    resource: 'devices',
    id: `${device.id}/logs`,
  });
  const { mutate, mutation } = useCustomMutation<ActivityRef>();
  const canFollow = device.capabilities.includes('logs_follow');
  const [following, setFollowing] = useState(canFollow);
  // What Segui showed when it was turned off.
  const [frozen, setFrozen] = useState<LogEntry[] | null>(null);
  const [renewAt, setRenewAt] = useState(0);
  const [ownActivity, setOwnActivity] = useState<string>();
  const [copied, setCopied] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const online = device.presence === 'online';
  const logs = query.data?.data;
  const snapshot = logs?.snapshot;
  const request = logs?.request;
  const pending = !!request && OPEN.includes(request.state);
  // The latest request ended without a snapshot: what is shown, if anything, is older.
  const failed =
    !!request &&
    !pending &&
    (!snapshot || request.createdAt > snapshot.requestedAt);
  // A follow this tab asked for failed: it is not asked again by itself.
  const followFailed = failed && request?.activityId === ownActivity;
  const entries = [...(frozen ?? snapshot?.entries ?? [])].reverse();
  const live = following && !frozen && online && !followFailed;

  const send = (path: 'logs-read' | 'logs-follow') => {
    setCopied(false);
    mutate(
      {
        url: `/api/devices/${device.id}/${path}`,
        method: 'post',
        values: {},
        successNotification: false,
        errorNotification: (error?: HttpError) => ({
          type: 'error',
          message: 'Lettura dei log non avviata',
          description: error?.message,
        }),
      },
      {
        onSuccess: ({ data }) => {
          setOwnActivity(data.activityId);
          if (path === 'logs-follow') setRenewAt(Date.now() + RENEW_MS);
        },
      },
    );
  };
  const follow = useEffectEvent(() => send('logs-follow'));

  // Segui: keeps a logs.follow running on the device while this tab is open; it ends by itself when the tab closes.
  useEffect(() => {
    if (!live || !logs || pending || mutation.isPending || mutation.isError) {
      return;
    }
    const timer = setTimeout(follow, Math.max(0, renewAt - Date.now()));
    return () => clearTimeout(timer);
  }, [live, logs, pending, mutation.isPending, mutation.isError, renewAt]);

  // The newest event is at the bottom: show it whenever the list changes, unless the view is paused.
  useLayoutEffect(() => {
    if (!frozen && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [frozen, snapshot]);

  const toggle = (on: boolean) => {
    setFollowing(on);
    setFrozen(on ? null : (snapshot?.entries ?? null));
    if (on) {
      mutation.reset();
      setRenewAt(0);
    }
  };

  const copy = async () => {
    const text = entries.map(line).join('\n');
    // The Clipboard API exists only in secure contexts; a console on plain HTTP copies the selection.
    if (navigator.clipboard) await navigator.clipboard.writeText(text);
    else {
      window.getSelection()?.selectAllChildren(listRef.current!);
      document.execCommand('copy');
    }
    setCopied(true);
  };

  if (query.isError) {
    return (
      <div role="alert" className="rounded-lg border px-4 py-3 text-sm">
        <p className="text-destructive">{query.error.message}</p>
        <Button
          variant="outline"
          className="mt-3"
          onClick={() => void query.refetch()}
        >
          Riprova
        </Button>
      </div>
    );
  }
  if (!logs) return <Skeleton className="h-64" />;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground" role="status">
          {!online
            ? 'Il dispositivo è offline: i log mostrati non sono attuali.'
            : pending && !snapshot
              ? 'Lettura dei log in corso…'
              : snapshot
                ? 'Eventi del servizio ThinMe, dal più vecchio al più recente.'
                : 'Nessun log letto.'}
        </span>
        <div className="flex items-center gap-2">
          {canFollow && (
            <div className="mr-2 flex items-center gap-2">
              <Switch
                id="logs-follow"
                checked={following}
                disabled={!online}
                onCheckedChange={toggle}
              />
              <Label htmlFor="logs-follow">Segui</Label>
            </div>
          )}
          {entries.length > 0 && (
            <Button variant="outline" onClick={() => void copy()}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? 'Copiati' : 'Copia'}
            </Button>
          )}
          {!live && (
            <Button
              variant="outline"
              disabled={!online || pending || mutation.isPending}
              title={online ? undefined : 'Il dispositivo è offline.'}
              onClick={() => {
                setFrozen(null);
                send('logs-read');
              }}
            >
              <RefreshCw aria-hidden />
              Aggiorna
            </Button>
          )}
        </div>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          Ultima lettura non riuscita:{' '}
          {request.state === 'expired'
            ? 'il dispositivo non ha risposto in tempo'
            : (request.error ?? 'il dispositivo non ha inviato log validi')}
          .{snapshot && ' I log mostrati sono quelli della lettura precedente.'}
        </p>
      )}
      {snapshot && (
        <div className="overflow-hidden rounded-lg border bg-card">
          {entries.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              Nessun evento esportabile negli ultimi 100 del servizio.
            </p>
          ) : (
            <div
              ref={listRef}
              role="log"
              aria-label="Eventi del servizio ThinMe"
              className="max-h-[32rem] divide-y overflow-auto font-mono text-xs"
            >
              {entries.map((e, i) => {
                const level =
                  e.priority === undefined ? undefined : LEVEL[e.priority];
                return (
                  <div
                    key={i}
                    className="grid grid-cols-[11.5rem_5.5rem_7rem_1fr] items-start gap-x-3 px-4 py-2 hover:bg-muted/50"
                  >
                    <time dateTime={e.time} className="text-muted-foreground">
                      {stamp(e.time)}
                    </time>
                    <span>
                      {level && (
                        <Badge
                          variant={level.variant ?? 'outline'}
                          className={cn(
                            'font-mono text-[10px]',
                            level.className,
                          )}
                        >
                          {level.label}
                        </Badge>
                      )}
                    </span>
                    <span className="truncate text-muted-foreground">
                      {e.source}
                    </span>
                    <span className="break-words whitespace-pre-wrap">
                      {e.message}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-2 border-t px-4 py-2 font-mono text-xs text-muted-foreground">
            <span
              aria-hidden
              className={cn(
                'size-1.5 rounded-full',
                live ? 'animate-pulse bg-success' : 'bg-muted-foreground/50',
              )}
            />
            <span>
              {live ? 'In tempo reale' : frozen ? 'In pausa' : 'Lettura'} ·{' '}
              {entries.length} eventi · aggiornati{' '}
              <DateTime value={snapshot.receivedAt} />
            </span>
            {snapshot.truncated && (
              <span>
                · eventi più vecchi esclusi (limite 100 eventi o 32 KiB)
              </span>
            )}
            {snapshot.omitted > 0 && (
              <span>
                · {snapshot.omitted} non esportati (altre sorgenti o contenuto
                non sicuro)
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
