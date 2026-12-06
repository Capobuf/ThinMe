import { useList } from '@refinedev/core';
import {
  CircleCheck,
  Inbox,
  type LucideIcon,
  Monitor,
  MonitorCog,
  TriangleAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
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
  ADOPTABLE,
  CONFIG_STATE,
  type ConfigState,
  PRESENCE,
  configStateKey,
  actor,
  type Tone,
} from '@/lib/presence';
import { cn } from '@/lib/utils';
import type { ActivitySummary } from '../../../server/src/activities/activities.types';
import type {
  DeviceSummary,
  Enrollment,
  Presence,
} from '../../../server/src/devices/devices.types';
import { useLiveDevices } from '../hooks/use-live-devices';
import { ActivityStatus } from './activities';
import { DateTime, StaleNotice } from './devices';

/** Devices the console manages: approved, not revoked; pending requests are counted apart. */
const MANAGED: Enrollment[] = ['registered', 'adopting', 'adopted', 'failed'];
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
        reason: 'Adozione non riuscita',
        tone: 'destructive',
        to: `/devices/${device.id}?tab=activities`,
      });
    } else if (device.enrollment === 'adopted') {
      const state = configStateKey(device);
      if (NEEDS_ACTION.includes(state)) {
        found.push({
          device,
          reason: `Configurazione: ${CONFIG_STATE[state].label.toLowerCase()}`,
          detail: device.configError ?? undefined,
          tone: CONFIG_STATE[state].tone,
          to: `/devices/${device.id}?tab=configuration`,
        });
      }
    } else if (device.enrollment === 'pending') {
      found.push({
        device,
        reason: 'Richiesta di registrazione',
        detail: <DateTime value={device.createdAt} />,
        tone: 'primary',
        to: '/devices?tab=requests',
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
  const pending = data.filter((d) => d.enrollment === 'pending').length;
  const adopted = count((d) => d.enrollment === 'adopted');
  const failed = count((d) => d.enrollment === 'failed');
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
              dispositivo, poi approva e adotta la richiesta.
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
              detail={adopted === 1 ? '1 adottato' : `${adopted} adottati`}
              to="/devices"
            />
            <Metric
              label="Da adottare"
              icon={MonitorCog}
              loading={isLoading}
              value={count((d) => ADOPTABLE.includes(d.enrollment))}
              detail={
                failed > 0
                  ? `Di cui ${failed} con adozione non riuscita`
                  : 'Approvati, non ancora adottati'
              }
              to="/devices?enrollment=registered,failed"
            />
            <Metric
              label="Richieste"
              icon={Inbox}
              loading={isLoading}
              value={pending}
              detail="In attesa di approvazione"
              to="/devices?tab=requests"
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
          <div className="grid items-start gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>Presenza</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {isLoading ? (
                  <Skeleton className="h-2 w-full" />
                ) : (
                  <div
                    role="img"
                    aria-label="Distribuzione della presenza"
                    className="flex h-2 overflow-hidden rounded-full bg-muted"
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
                )}
                <ul className="flex flex-col">
                  {(Object.keys(PRESENCE) as Presence[]).map((p) => (
                    <li key={p}>
                      <Link
                        to={`/devices?presence=${p}`}
                        className="-mx-2 flex items-center justify-between rounded-md px-2 py-1.5 text-sm transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <Status tone={PRESENCE[p].tone}>
                          {PRESENCE[p].label}
                        </Status>
                        <span className="font-medium tabular-nums">
                          {isLoading ? '—' : count((d) => d.presence === p)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Richiede attenzione</CardTitle>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <Skeleton className="h-16 w-full" />
                ) : toDo.length === 0 ? (
                  <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
                    <CircleCheck aria-hidden className="size-4 text-success" />
                    Nessun problema o richiesta in sospeso.
                  </p>
                ) : (
                  <ul className="-mx-2 flex flex-col">
                    {toDo.slice(0, MAX_ISSUES).map((issue) => (
                      <li key={`${issue.device.id}-${issue.reason}`}>
                        <Link
                          to={issue.to}
                          className="grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)] items-start gap-4 rounded-md px-2 py-2 text-sm transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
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
                      <li className="px-2 pt-2 text-xs text-muted-foreground">
                        Altri {toDo.length - MAX_ISSUES} in Dispositivi.
                      </li>
                    )}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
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
}: {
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
    </Link>
  );
}

const RECENT = 6;

function RecentActivities() {
  const {
    query: { isLoading, isError, error },
    result: { data },
  } = useList<ActivitySummary>({
    resource: 'activities',
    pagination: { currentPage: 1, pageSize: RECENT },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Attività recenti</CardTitle>
        <CardAction>
          <Button variant="link" size="sm" className="h-auto p-0" asChild>
            <Link to="/activities">Tutte le attività</Link>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : isError ? (
          <p role="alert" className="text-sm text-destructive">
            Impossibile caricare le attività: {error.message}
          </p>
        ) : data.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            Nessuna attività. Adozioni e applicazioni della configurazione
            compaiono qui.
          </p>
        ) : (
          <ul className="flex flex-col divide-y">
            {data.map((activity) => (
              <li
                key={activity.id}
                className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] items-start gap-4 py-2.5 text-sm first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">
                    {ACTIVITY_TYPE[activity.type]}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {actor(activity)} · <DateTime value={activity.createdAt} />
                  </span>
                </div>
                <span className="truncate">
                  {activity.targets.length === 1 ? (
                    <Link
                      to={`/devices/${activity.targets[0].device.id}?tab=activities`}
                      className="underline-offset-4 hover:underline"
                    >
                      {activity.targets[0].device.name}
                    </Link>
                  ) : (
                    `${activity.targets.length} dispositivi`
                  )}
                </span>
                <ActivityStatus targets={activity.targets} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
