import { useList } from '@refinedev/core';
import {
  CircleCheck,
  Inbox,
  type LucideIcon,
  Monitor,
  MonitorCog,
  TriangleAlert,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
import { Status } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  ACTIVITY_TYPE,
  CONFIG_STATE,
  type ConfigState,
  MANAGED,
  PRESENCE,
  TARGET_STATE,
  TONE_DOT,
  TONE_TEXT,
  activityOutcome,
  actor,
  configStateKey,
  targetTone,
  type Tone,
} from '@/lib/presence';
import { cn } from '@/lib/utils';
import type { ActivitySummary } from '../../../server/src/activities/activities.types';
import type {
  DeviceSummary,
  Presence,
} from '../../../server/src/devices/devices.types';
import { useLiveDevices } from '../hooks/use-live-devices';
import { ActivitySheet } from './activities';
import { DateTime, StaleNotice } from './devices';

const NEEDS_ACTION: ConfigState[] = ['error', 'reboot', 'logout', 'outdated'];
const PRESENCE_BAR: Record<Presence, string> = {
  online: 'bg-success',
  offline: 'bg-muted-foreground/45',
  unknown: 'bg-muted-foreground/15',
};
const MAX_ISSUES = 8;

type Issue = {
  device: DeviceSummary;
  reason: string;
  detail?: ReactNode;
  tone: Tone;
  to: string;
};

/** Things to act on, worst first; each links where it can be handled. */
function issues(devices: DeviceSummary[]): Issue[] {
  const found: Issue[] = [];
  for (const device of devices) {
    if (device.enrollment === 'failed') {
      found.push({
        device,
        reason: 'Configurazione postazione non riuscita',
        tone: 'destructive',
        to: `/devices/${device.id}?tab=activities`,
      });
    } else if (device.enrollment === 'adopted') {
      const state = configStateKey(device);
      if (state && NEEDS_ACTION.includes(state)) {
        found.push({
          device,
          reason: `Configurazione: ${CONFIG_STATE[state].label.toLowerCase()}`,
          detail: device.configError ?? undefined,
          tone: CONFIG_STATE[state].tone,
          to: `/devices/${device.id}?tab=configuration`,
        });
      }
    }
    if (device.replacement) {
      found.push({
        device,
        reason: 'Nuova installazione da riassociare',
        detail: <DateTime value={device.replacement.createdAt} />,
        tone: 'primary',
        to: '/devices?enrollment=pending',
      });
    } else if (device.enrollment === 'pending') {
      found.push({
        device,
        reason: 'In attesa di adozione',
        detail: <DateTime value={device.createdAt} />,
        tone: 'primary',
        to: '/devices?enrollment=pending',
      });
    }
  }
  const rank: Partial<Record<Tone, number>> = { destructive: 0, warning: 1 };
  return found.sort((a, b) => (rank[a.tone] ?? 2) - (rank[b.tone] ?? 2));
}

/** Panoramica (UI.md §5.2): fleet counters, presence, what needs attention and the latest activities; live via SSE. */
export function Overview() {
  const live = useLiveDevices();
  const {
    query: { isLoading, isError, error, refetch },
    result: { data },
  } = useList<DeviceSummary>({
    resource: 'devices',
    pagination: { mode: 'off' },
  });
  const managed = data.filter((d) => MANAGED.includes(d.enrollment));
  const count = (test: (device: DeviceSummary) => boolean) =>
    managed.filter(test).length;
  // A new installation shown in its device's row is a request too.
  const pending = data.filter(
    (d) => d.enrollment === 'pending' || d.replacement,
  ).length;
  const failed = count((d) => d.enrollment === 'failed');
  // As the list's Configurazione filter counts them: a device without a profile is "Senza profilo".
  const toPrepare = count((d) =>
    ['unprepared', 'prepare_failed'].includes(configStateKey(d) ?? ''),
  );
  const configErrors = count(
    (d) => d.enrollment === 'adopted' && configStateKey(d) === 'error',
  );
  const toDo = issues(data);

  return (
    <ListView>
      <ListViewHeader title="Panoramica" />
      <StaleNotice live={live} />
      {isError ? (
        <div
          role="alert"
          className="rounded-xl border bg-card px-4 py-3 text-sm shadow-xs"
        >
          <p className="font-medium text-destructive">
            Impossibile caricare i dispositivi.
          </p>
          <p className="text-muted-foreground">{error.message}</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => void refetch()}
          >
            Riprova
          </Button>
        </div>
      ) : !isLoading && managed.length === 0 && pending === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card px-4 py-14 text-center shadow-xs">
          <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Monitor aria-hidden className="size-5" />
          </span>
          <div>
            <p className="font-medium">Nessun dispositivo gestito</p>
            <p className="text-sm text-muted-foreground">
              Installa l’agent su un PC Ubuntu con il comando di Aggiungi
              dispositivo, poi adottalo dalla lista Dispositivi.
            </p>
          </div>
          <Button asChild>
            <Link to="/devices">Vai a Dispositivi</Link>
          </Button>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Metric
              label="Dispositivi gestiti"
              icon={Monitor}
              loading={isLoading}
              value={managed.length}
              detail={(Object.keys(PRESENCE) as Presence[])
                .map((p) => [p, count((d) => d.presence === p)] as const)
                .filter(([p, n]) => n > 0 || p !== 'unknown')
                .map(([p, n]) => `${n} ${PRESENCE[p].label.toLowerCase()}`)
                .join(' · ')}
              to="/devices"
            >
              <div
                role="img"
                aria-label="Distribuzione della presenza"
                className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-muted"
              >
                {(Object.keys(PRESENCE) as Presence[]).map((p) => (
                  <div
                    key={p}
                    className={cn(
                      'transition-[width] duration-normal',
                      PRESENCE_BAR[p],
                    )}
                    style={{
                      width: `${(count((d) => d.presence === p) / Math.max(managed.length, 1)) * 100}%`,
                    }}
                  />
                ))}
              </div>
            </Metric>
            <Metric
              label="Da configurare"
              icon={MonitorCog}
              loading={isLoading}
              value={toPrepare}
              detail={
                failed > 0
                  ? `Di cui ${failed} con configurazione non riuscita`
                  : 'Adottati, postazione non ancora configurata'
              }
              to="/devices?config=unprepared,prepare_failed"
            />
            <Metric
              label="Da adottare"
              icon={Inbox}
              loading={isLoading}
              value={pending}
              detail="In attesa di adozione"
              to="/devices?enrollment=pending"
            />
            <Metric
              label="Configurazioni con errore"
              icon={TriangleAlert}
              loading={isLoading}
              value={configErrors}
              alert={configErrors > 0}
              detail="Non applicate dall’agent"
              to="/devices?config=error"
            />
          </div>
          <Card size="sm">
            <CardHeader className={cn(toDo.length > 0 && 'border-b')}>
              <CardTitle className="flex items-center gap-2">
                Richiede attenzione
                {toDo.length > 0 && (
                  <span className="rounded-full bg-muted px-1.5 text-xs font-normal text-muted-foreground tabular-nums">
                    {toDo.length}
                  </span>
                )}
              </CardTitle>
              {!isLoading && toDo.length === 0 && (
                <CardAction className="flex items-center gap-2 text-muted-foreground">
                  <CircleCheck aria-hidden className="size-4 text-success" />
                  Nessun problema o richiesta in sospeso
                </CardAction>
              )}
            </CardHeader>
            {isLoading ? (
              <CardContent>
                <Skeleton className="h-8 w-full" />
              </CardContent>
            ) : (
              toDo.length > 0 && (
                <CardContent className="px-1.5">
                  <ul className="flex flex-col">
                    {toDo.slice(0, MAX_ISSUES).map((issue) => (
                      <li key={`${issue.device.id}-${issue.reason}`}>
                        <Link
                          to={issue.to}
                          className="grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)] items-start gap-4 rounded-md px-2.5 py-2 transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <span className="truncate font-medium">
                            {issue.device.name}
                          </span>
                          <Status tone={issue.tone} detail={issue.detail}>
                            {issue.reason}
                          </Status>
                        </Link>
                      </li>
                    ))}
                    {toDo.length > MAX_ISSUES && (
                      <li className="px-2.5 pt-1 text-xs text-muted-foreground">
                        Altri {toDo.length - MAX_ISSUES} in Dispositivi.
                      </li>
                    )}
                  </ul>
                </CardContent>
              )
            )}
          </Card>
          <RecentActivities />
        </>
      )}
    </ListView>
  );
}

function Metric({
  label,
  icon: Icon,
  value,
  detail,
  to,
  loading,
  alert,
  children,
}: {
  children?: ReactNode;
  label: string;
  icon: LucideIcon;
  value: number;
  detail: string;
  to: string;
  loading: boolean;
  alert?: boolean;
}) {
  return (
    <Link
      to={to}
      className="flex flex-col gap-1 rounded-xl border bg-card p-4 shadow-xs transition-[border-color,box-shadow] outline-none hover:border-primary/30 hover:shadow-sm focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="flex items-center justify-between text-sm text-muted-foreground">
        {label}
        <Icon
          aria-hidden
          className={cn('size-4', alert && 'text-destructive')}
        />
      </span>
      {loading ? (
        <Skeleton className="my-1 h-7 w-12" />
      ) : (
        <span
          className={cn(
            'text-2xl font-semibold tabular-nums',
            alert && 'text-destructive',
          )}
        >
          {value}
        </span>
      )}
      <span className="truncate text-xs text-muted-foreground">{detail}</span>
      {children}
    </Link>
  );
}

const RECENT = 6;

/** The latest activities as a timeline; each opens its detail. */
function RecentActivities() {
  const [openId, setOpenId] = useState<string>();
  const {
    query: { isLoading, isError, error },
    result: { data },
  } = useList<ActivitySummary>({
    resource: 'activities',
    pagination: { currentPage: 1, pageSize: RECENT },
  });

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Attività recenti</CardTitle>
        <CardAction>
          <Button variant="link" size="sm" className="h-auto p-0" asChild>
            <Link to="/activities">Tutte le attività</Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="px-1.5">
        {isLoading ? (
          <Skeleton className="mx-2.5 h-24" />
        ) : isError ? (
          <p role="alert" className="px-2.5 text-destructive">
            Impossibile caricare le attività: {error.message}
          </p>
        ) : data.length === 0 ? (
          <p className="px-2.5 py-1 text-muted-foreground">
            Nessuna attività. Adozioni e applicazioni della configurazione
            compaiono qui.
          </p>
        ) : (
          <ol className="flex flex-col">
            {data.map((activity) => {
              const single = activity.targets.length === 1;
              const outcome = single
                ? {
                    label: TARGET_STATE[activity.targets[0].state],
                    tone: targetTone(activity.targets[0]),
                  }
                : activityOutcome(activity.targets);
              return (
                <li key={activity.id} className="group/item flex">
                  {/* The rail: a line through every dot, from the first to the last. */}
                  <span
                    aria-hidden
                    className="relative flex w-7 shrink-0 justify-center before:absolute before:inset-y-0 before:w-px before:bg-border group-first/item:before:top-4 group-last/item:before:bottom-auto group-last/item:before:h-4"
                  >
                    <span
                      className={cn(
                        'relative mt-3.5 size-2 rounded-full ring-3',
                        TONE_DOT[outcome.tone],
                      )}
                    />
                  </span>
                  <button
                    type="button"
                    onClick={() => setOpenId(activity.id)}
                    className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-2 py-2 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <span className="flex items-baseline justify-between gap-4">
                      <span className="truncate">
                        <span className="font-medium">
                          {ACTIVITY_TYPE[activity.type]}
                        </span>
                        <span className="text-muted-foreground">
                          {' · '}
                          {single
                            ? activity.targets[0].device.name
                            : `${activity.targets.length} dispositivi`}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        <DateTime value={activity.createdAt} />
                      </span>
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {actor(activity)} ·{' '}
                      <span className={TONE_TEXT[outcome.tone]}>
                        {outcome.label}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
      <ActivitySheet
        activity={data.find((activity) => activity.id === openId)}
        onClose={() => setOpenId(undefined)}
      />
    </Card>
  );
}
