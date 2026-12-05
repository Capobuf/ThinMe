import { useLogin, useRefineOptions } from '@refinedev/core';
import { useState } from 'react';
import { InputPassword } from '@/components/refine-ui/form/input-password';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

/** Refine block, adapted: local accounts only (no sign-up, social login or "remember me"); failures arrive as notifications. */
export const SignInForm = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { title } = useRefineOptions();
  const { mutate: login, isPending } = useLogin();

  return (
    <div
      className={cn(
        'flex',
        'flex-col',
        'items-center',
        'justify-center',
        'px-6',
        'py-8',
        'min-h-svh',
      )}
    >
      <Card className={cn('w-full', 'max-w-sm')}>
        <CardHeader>
          <div
            className={cn('flex', 'items-center', 'gap-2', '[&>svg]:size-5')}
          >
            {title.icon}
            <span className="font-semibold">{title.text}</span>
          </div>
          <CardTitle className="text-2xl">Accedi</CardTitle>
          <CardDescription>
            Usa l'account creato da un amministratore.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className={cn('flex', 'flex-col', 'gap-4')}
            onSubmit={(event) => {
              event.preventDefault();
              login({ email, password });
            }}
          >
            <div className={cn('flex', 'flex-col', 'gap-2')}>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className={cn('flex', 'flex-col', 'gap-2')}>
              <Label htmlFor="password">Password</Label>
              <InputPassword
                id="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={isPending}>
              Accedi
            </Button>
            {window.location.protocol === 'http:' && (
              <p className="text-xs text-muted-foreground">
                Connessione HTTP: traffico e credenziali non sono cifrati.
              </p>
            )}
          </form>
        </CardContent>
      </Card>
    </div>
  );
};

SignInForm.displayName = 'SignInForm';
