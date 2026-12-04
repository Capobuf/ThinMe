import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import type { SessionUser } from '../../server/src/auth/auth.types';
import { ApiError, api } from './api';
import { Devices } from './Devices';
import { Login } from './Login';

export default function App() {
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api<SessionUser>('/auth/me'),
    retry: false,
  });

  if (me.error instanceof ApiError && me.error.status === 401) {
    return <Login />;
  }
  // A failed refresh keeps the page: the live banner already says the data may be stale.
  if (me.data) return <Devices user={me.data} />;
  if (me.isError) {
    return (
      <main
        role="alert"
        className="flex min-h-svh flex-col items-center justify-center gap-3 bg-background p-6 text-sm text-foreground"
      >
        <p>Impossibile contattare il server.</p>
        <p className="text-muted-foreground">{me.error.message}</p>
        <Button variant="outline" onClick={() => void me.refetch()}>
          Riprova
        </Button>
      </main>
    );
  }
  return null;
}
