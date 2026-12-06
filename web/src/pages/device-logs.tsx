import { type HttpError, useCustomMutation, useOne } from '@refinedev/core';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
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
// Syslog priorities as journald records them.
const LEVEL = [
  'critico',
  'critico',
  'critico',
  'errore',
  'avviso',
  'nota',
  'info',
  'debug',
];
const time = new Intl.DateTimeFormat('it-IT', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const line = (e: LogEntry) =>
  [
    time.format(new Date(e.time)),
    e.source,
    e.priority === undefined ? '' : LEVEL[e.priority],
    e.message,
  ].join('\t');

/**
 * Log (issue #41): the latest snapshot of the agent service's journal, as the agent exported it (known events,
 * redacted), read on request with Aggiorna. Admins and technicians only; nothing live or kept as history.
 */
export function DeviceLogs({ device }: { device: DeviceSummary }) {
  // Under the devices resource so the console's device events refresh it.
  const { query } = useOne<DeviceLogsSummary>({
    resource: 'devices',
    id: `${device.id}/logs`,
  });
  const { mutate, mutation } = useCustomMutation<ActivityRef>();
  const [copied, setCopied] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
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

  const copy = async () => {
    const text = snapshot!.entries.map(line).join('\n');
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
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground" role="status">
          {pending ? (
            'Lettura dei log in corso…'
          ) : snapshot ? (
            <>
              Ultima lettura <DateTime value={snapshot.receivedAt} />
              {!online && ' · dati non attuali: il dispositivo è offline'}
            </>
          ) : (
            'Nessun log letto: usa Aggiorna per leggerli dal dispositivo.'
          )}
        </span>
        <div className="flex gap-2">
          {snapshot && snapshot.entries.length > 0 && (
            <Button variant="outline" onClick={() => void copy()}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? 'Copiati' : 'Copia'}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={!online || pending || mutation.isPending}
            title={online ? undefined : 'Il dispositivo è offline.'}
            onClick={() => {
              setCopied(false);
              mutate({
                url: `/api/devices/${device.id}/logs-read`,
                method: 'post',
                values: {},
                successNotification: false,
                errorNotification: (error?: HttpError) => ({
                  type: 'error',
                  message: 'Lettura dei log non avviata',
                  description: error?.message,
                }),
              });
            }}
          >
            <RefreshCw aria-hidden />
            Aggiorna
          </Button>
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
        <div className="rounded-lg border">
          {snapshot.entries.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              Nessun evento esportabile negli ultimi 100 del servizio.
            </p>
          ) : (
            <ol
              ref={listRef}
              aria-label="Eventi del servizio ThinMe, dal più recente"
              className="max-h-[32rem] overflow-auto py-1 font-mono text-xs"
            >
              {snapshot.entries.map((e, i) => (
                <li
                  key={i}
                  className="grid grid-cols-[auto_auto_4.5rem_1fr] gap-x-3 px-4 py-0.5 hover:bg-muted/50"
                >
                  <time dateTime={e.time} className="text-muted-foreground">
                    {time.format(new Date(e.time))}
                  </time>
                  <span className="text-muted-foreground">{e.source}</span>
                  <span
                    className={cn(
                      'text-muted-foreground',
                      e.priority !== undefined &&
                        e.priority <= 3 &&
                        'text-destructive',
                      e.priority === 4 && 'text-warning',
                    )}
                  >
                    {e.priority === undefined ? '' : LEVEL[e.priority]}
                  </span>
                  <span className="break-words whitespace-pre-wrap">
                    {e.message}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {(snapshot.truncated || snapshot.omitted > 0) && (
            <p className="border-t px-4 py-2 text-xs text-muted-foreground">
              {[
                snapshot.truncated &&
                  'Eventi più vecchi esclusi per il limite di 32 KiB.',
                snapshot.omitted > 0 &&
                  `${snapshot.omitted} eventi non esportati (altre sorgenti o contenuto non sicuro).`,
              ]
                .filter(Boolean)
                .join(' ')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
