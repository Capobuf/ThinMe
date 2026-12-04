import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { SessionUser } from '../../server/src/auth/auth.types';
import { api } from './api';

export function Login() {
  const queryClient = useQueryClient();
  const login = useMutation({
    mutationFn: (form: FormData) =>
      api<SessionUser>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: form.get('username'),
          password: form.get('password'),
        }),
      }),
    onSuccess: (user) => queryClient.setQueryData(['me'], user),
  });

  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-6 text-sm text-foreground">
      <form
        className="flex w-full max-w-sm flex-col gap-4 rounded-lg border p-6"
        onSubmit={(event) => {
          event.preventDefault();
          login.mutate(new FormData(event.currentTarget));
        }}
      >
        <h1 className="text-2xl font-semibold">ThinMe</h1>
        <div className="flex flex-col gap-2">
          <Label htmlFor="username">Username</Label>
          <Input
            id="username"
            name="username"
            autoComplete="username"
            required
            autoFocus
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            aria-describedby={login.isError ? 'login-error' : undefined}
          />
        </div>
        {login.isError && (
          <p id="login-error" role="alert" className="text-destructive">
            {login.error.message}
          </p>
        )}
        <Button type="submit" disabled={login.isPending}>
          Accedi
        </Button>
        {window.location.protocol === 'http:' && (
          <p className="text-xs text-muted-foreground">
            Connessione HTTP: traffico e credenziali non sono cifrati.
          </p>
        )}
      </form>
    </main>
  );
}
