import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleHelp, CircleX, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type {
  ComponentStatus,
  HealthResponse,
} from '../../server/src/health/health.types';

type RowState = ComponentStatus | 'unknown';

async function fetchHealth(): Promise<HealthResponse> {
  const response = await fetch('/api/health');
  // 503 carries the same body as 200, with the failing components marked down.
  if (response.status !== 200 && response.status !== 503) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as HealthResponse;
}

function StatusLabel({
  state,
  pending,
}: {
  state: RowState;
  pending: boolean;
}) {
  if (state === 'up') {
    return (
      <span className="flex items-center gap-1.5">
        <CircleCheck aria-hidden />
        Attivo
      </span>
    );
  }
  if (state === 'down') {
    return (
      <span className="flex items-center gap-1.5 text-destructive">
        <CircleX aria-hidden />
        Non raggiungibile
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <CircleHelp aria-hidden />
      {pending ? 'Verifica in corso' : 'Non verificato'}
    </span>
  );
}

export default function App() {
  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    retry: false,
  });

  // After a failed refetch the query keeps the last good data: it no longer describes the services.
  const health = isError ? undefined : data;
  const rows: { label: string; state: RowState }[] = [
    { label: 'Server', state: isError ? 'down' : health ? 'up' : 'unknown' },
    { label: 'Database', state: health?.database ?? 'unknown' },
    { label: 'Broker MQTT', state: health?.broker ?? 'unknown' },
  ];

  return (
    <div className="min-h-svh bg-background text-sm text-foreground">
      <header className="border-b px-6 py-3 font-semibold">ThinMe</header>
      <main className="mx-auto max-w-3xl px-6 py-8">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Stato servizi</h1>
          <Button
            variant="outline"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={isFetching ? 'animate-spin' : undefined} />
            Aggiorna
          </Button>
        </div>
        <ul className="mt-6 divide-y rounded-lg border">
          {rows.map((row) => (
            <li
              key={row.label}
              className="flex items-center justify-between px-4 py-3"
            >
              <span className="font-medium">{row.label}</span>
              <StatusLabel state={row.state} pending={isPending} />
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
