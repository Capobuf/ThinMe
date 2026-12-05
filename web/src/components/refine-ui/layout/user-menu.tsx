import { useGetIdentity, useLogout, useNotification } from '@refinedev/core';
import { ChevronsUpDown, KeyRound, LogOut } from 'lucide-react';
import { useState } from 'react';
import { InputPassword } from '@/components/refine-ui/form/input-password';
import { UserAvatar } from '@/components/refine-ui/layout/user-avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import {
  authClient,
  authErrorMessage,
  type Identity,
  ROLE_LABELS,
} from '../../../providers';

/** The personal profile (UI.md §5.14): who is signed in, change password, sign out. */
export function UserMenu() {
  const { data: user } = useGetIdentity<Identity>();
  const { mutate: logout, isPending: loggingOut } = useLogout();
  const [changingPassword, setChangingPassword] = useState(false);

  if (!user) return <Skeleton className="h-12 w-full" />;
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" tooltip={user.name}>
              <UserAvatar name={user.name} />
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate font-medium">{user.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {user.email}
                </span>
              </span>
              <ChevronsUpDown aria-hidden className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="end" className="min-w-56">
            <DropdownMenuLabel className="font-normal">
              <div className="font-medium">{user.name}</div>
              <div className="text-xs text-muted-foreground">
                {user.email} · {ROLE_LABELS[user.role]}
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setChangingPassword(true)}>
              <KeyRound aria-hidden />
              Cambia password
            </DropdownMenuItem>
            <DropdownMenuItem disabled={loggingOut} onSelect={() => logout()}>
              <LogOut aria-hidden />
              Esci
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ChangePasswordDialog
          open={changingPassword}
          onOpenChange={setChangingPassword}
        />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function ChangePasswordDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { open: notify } = useNotification();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const close = (next: boolean) => {
    if (!next) {
      setCurrentPassword('');
      setNewPassword('');
      setError(undefined);
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            setPending(true);
            const { error: failure } = await authClient.changePassword({
              currentPassword,
              newPassword,
              revokeOtherSessions: true,
            });
            setPending(false);
            if (failure) {
              setError(authErrorMessage(failure));
              return;
            }
            close(false);
            notify?.({ type: 'success', message: 'Password cambiata' });
          }}
        >
          <DialogHeader>
            <DialogTitle>Cambia password</DialogTitle>
            <DialogDescription>
              Le altre sessioni aperte con il tuo account verranno chiuse.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="current-password">Password attuale</Label>
            <InputPassword
              id="current-password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-password">Nuova password</Label>
            <InputPassword
              id="new-password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
              aria-describedby="new-password-hint"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <p id="new-password-hint" className="text-xs text-muted-foreground">
              Da 8 a 128 caratteri.
            </p>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => close(false)}
            >
              Annulla
            </Button>
            <Button type="submit" disabled={pending}>
              Cambia password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
