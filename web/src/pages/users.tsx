import {
  type HttpError,
  useCustomMutation,
  useGetIdentity,
  useUpdate,
} from '@refinedev/core';
import { useModalForm } from '@refinedev/react-hook-form';
import { useTable } from '@refinedev/react-table';
import type { ColumnDef } from '@tanstack/react-table';
import { MoreHorizontal, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { type Control, Controller, type FieldError } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { DataTable } from '@/components/refine-ui/data-table/data-table';
import { DataTableSearch } from '@/components/refine-ui/data-table/data-table-toolbar';
import { UserAvatar } from '@/components/refine-ui/layout/user-avatar';
import { Status } from '@/components/status';
import { InputPassword } from '@/components/refine-ui/form/input-password';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  EMAIL_RULES,
  PASSWORD_RULES,
  REQUIRED,
  TEXT_RULES,
} from '@/lib/form-rules';
import { ROLES, type Role } from '../../../server/src/auth/roles';
import type { UserSummary } from '../../../server/src/users/users.types';
import { type Identity, ROLE_LABELS } from '../providers';

type CreateValues = Pick<UserSummary, 'name' | 'email' | 'role'> & {
  password: string;
};
type EditValues = Pick<UserSummary, 'name' | 'role'>;

const date = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short' });

/** Impostazioni › Utenti (UI.md §5.14): admins only, the server enforces it too. */
export function Users() {
  const { data: me } = useGetIdentity<Identity>();
  const [resetting, setResetting] = useState<UserSummary>();
  const [deactivating, setDeactivating] = useState<UserSummary>();
  const create = useModalForm<UserSummary, HttpError, CreateValues>({
    refineCoreProps: {
      resource: 'users',
      action: 'create',
      redirect: false,
      successNotification: (data) => ({
        type: 'success',
        message: 'Utente creato',
        description: data?.data.email,
      }),
      errorNotification: false, // shown in the dialog
    },
    syncWithLocation: false,
    // Dialogs are closed on purpose (Annulla); the page-leave warning stays for page forms.
    warnWhenUnsavedChanges: false,
  });
  const edit = useModalForm<UserSummary, HttpError, EditValues>({
    refineCoreProps: {
      resource: 'users',
      action: 'edit',
      redirect: false,
      errorNotification: false,
    },
    syncWithLocation: false,
    // Dialogs are closed on purpose (Annulla); the page-leave warning stays for page forms.
    warnWhenUnsavedChanges: false,
  });
  const { mutate: update } = useUpdate<UserSummary>();
  const actions: RowActions = {
    me: me?.id,
    edit: edit.modal.show,
    reset: setResetting,
    deactivate: setDeactivating,
    activate: (user) =>
      update({
        resource: 'users',
        id: user.id,
        values: { active: true },
        successNotification: {
          type: 'success',
          message: `${user.name} riattivato`,
        },
      }),
  };

  const columns = useMemo<ColumnDef<UserSummary>[]>(
    () => [
      {
        id: 'name',
        accessorKey: 'name',
        header: 'Nome',
        enableHiding: false,
        size: 300,
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <UserAvatar name={row.original.name} />
            <div className="flex min-w-0 flex-col">
              <span className="truncate font-medium">{row.original.name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {row.original.email}
              </span>
            </div>
          </div>
        ),
      },
      {
        id: 'role',
        accessorKey: 'role',
        header: 'Ruolo',
        cell: ({ row }) => ROLE_LABELS[row.original.role],
      },
      {
        id: 'active',
        header: 'Stato',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.active ? (
            <Status tone="success">Attivo</Status>
          ) : (
            <Status tone="unknown">Disattivato</Status>
          ),
      },
      {
        id: 'createdAt',
        accessorKey: 'createdAt',
        header: 'Creato il',
        cell: ({ row }) => (
          <time dateTime={row.original.createdAt}>
            {date.format(new Date(row.original.createdAt))}
          </time>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Azioni</span>,
        enableSorting: false,
        size: 56,
        cell: ({ row, table }) => (
          <UserActions
            user={row.original}
            actions={table.options.meta as RowActions}
          />
        ),
      },
    ],
    // No dependencies: new columns make Refine's react-table adapter reset the filters (the search).
    [],
  );
  const table = useTable<UserSummary>({
    columns,
    meta: actions,
    refineCoreProps: {
      resource: 'users',
      pagination: { pageSize: 25 },
      sorters: { initial: [{ field: 'name', order: 'asc' }] },
    },
  });
  const { filters, setFilters } = table.refineCore;
  const search =
    filters.find((f) => 'field' in f && f.field === 'q')?.value ?? '';

  return (
    <ListView>
      <ListViewHeader
        title="Utenti"
        actions={
          <Button onClick={() => create.modal.show()}>
            <Plus aria-hidden />
            Nuovo utente
          </Button>
        }
      />
      <DataTable
        id="users"
        table={table}
        toolbar={
          <DataTableSearch
            aria-label="Cerca utenti"
            placeholder="Nome o email"
            defaultValue={search}
            onChange={(event) =>
              setFilters(
                [
                  {
                    field: 'q',
                    operator: 'eq',
                    value: event.target.value || undefined,
                  },
                ],
                'replace',
              )
            }
          />
        }
        empty={
          search ? 'Nessun utente corrisponde alla ricerca.' : 'Nessun utente.'
        }
      />

      <Dialog
        open={create.modal.visible}
        onOpenChange={(open) => !open && create.modal.close()}
      >
        <DialogContent className="sm:max-w-md">
          <form
            noValidate
            // modal.submit closes only on success; failures are shown in the dialog.
            onSubmit={create.handleSubmit((values) =>
              Promise.resolve(create.modal.submit(values)).catch(
                () => undefined,
              ),
            )}
          >
            <DialogHeader className="mb-4">
              <DialogTitle>Nuovo utente</DialogTitle>
              <DialogDescription>
                Comunica tu la password all'utente: non viene inviata per email.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <FormField
                id="create-name"
                label="Nome"
                error={create.formState.errors.name}
              >
                <Input
                  id="create-name"
                  autoComplete="off"
                  aria-invalid={!!create.formState.errors.name}
                  {...create.register('name', TEXT_RULES)}
                />
              </FormField>
              <FormField
                id="create-email"
                label="Email"
                error={create.formState.errors.email}
              >
                <Input
                  id="create-email"
                  type="email"
                  autoComplete="off"
                  aria-invalid={!!create.formState.errors.email}
                  {...create.register('email', EMAIL_RULES)}
                />
              </FormField>
              <FormField
                id="create-password"
                label="Password"
                description="Da 8 a 128 caratteri."
                error={create.formState.errors.password}
              >
                <InputPassword
                  id="create-password"
                  autoComplete="new-password"
                  aria-invalid={!!create.formState.errors.password}
                  {...create.register('password', PASSWORD_RULES)}
                />
              </FormField>
              <RoleField
                id="create-role"
                control={create.control}
                error={create.formState.errors.role}
              />
              <FormError error={create.refineCore.mutation.error} />
            </FieldGroup>
            <DialogFooter className="mt-6">
              <Button
                type="button"
                variant="outline"
                onClick={create.modal.close}
              >
                Annulla
              </Button>
              <Button type="submit" disabled={create.refineCore.formLoading}>
                Crea utente
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={edit.modal.visible}
        onOpenChange={(open) => !open && edit.modal.close()}
      >
        <DialogContent className="sm:max-w-md">
          <form
            noValidate
            // modal.submit closes only on success; failures are shown in the dialog.
            // The dialog is filled with the whole record: send only what the API lets you change.
            onSubmit={edit.handleSubmit(({ name, role }) =>
              Promise.resolve(edit.modal.submit({ name, role })).catch(
                () => undefined,
              ),
            )}
          >
            <DialogHeader className="mb-4">
              <DialogTitle>Modifica utente</DialogTitle>
              <DialogDescription>
                {edit.refineCore.query?.data?.data.email}
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <FormField
                id="edit-name"
                label="Nome"
                error={edit.formState.errors.name}
              >
                <Input
                  id="edit-name"
                  autoComplete="off"
                  aria-invalid={!!edit.formState.errors.name}
                  {...edit.register('name', TEXT_RULES)}
                />
              </FormField>
              <RoleField
                id="edit-role"
                control={edit.control}
                error={edit.formState.errors.role}
                description="Cambiare ruolo chiude le sessioni aperte dell'utente."
              />
              <FormError error={edit.refineCore.mutation.error} />
            </FieldGroup>
            <DialogFooter className="mt-6">
              <Button
                type="button"
                variant="outline"
                onClick={edit.modal.close}
              >
                Annulla
              </Button>
              <Button type="submit" disabled={edit.refineCore.formLoading}>
                Salva
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ResetPasswordDialog
        user={resetting}
        onClose={() => setResetting(undefined)}
      />
      <DeactivateDialog
        user={deactivating}
        onClose={() => setDeactivating(undefined)}
      />
    </ListView>
  );
}

type RowActions = {
  me?: string;
  edit: (id: string) => void;
  reset: (user: UserSummary) => void;
  deactivate: (user: UserSummary) => void;
  activate: (user: UserSummary) => void;
};

function UserActions({
  user,
  actions,
}: {
  user: UserSummary;
  actions: RowActions;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Azioni per ${user.name}`}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => actions.edit(user.id)}>
          Modifica
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.reset(user)}>
          Reimposta password
        </DropdownMenuItem>
        {!user.active ? (
          <DropdownMenuItem onSelect={() => actions.activate(user)}>
            Riattiva
          </DropdownMenuItem>
        ) : (
          user.id !== actions.me && (
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => actions.deactivate(user)}
            >
              Disattiva
            </DropdownMenuItem>
          )
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RoleField<T extends { role: Role }>({
  id,
  control,
  error,
  description,
}: {
  id: string;
  control: Control<T>;
  error?: FieldError;
  description?: string;
}) {
  return (
    <FormField id={id} label="Ruolo" description={description} error={error}>
      <Controller
        // Both forms have a `role` field; react-hook-form cannot express that generically.
        control={control as unknown as Control<{ role: Role }>}
        name="role"
        rules={{ required: REQUIRED }}
        render={({ field }) => (
          <Select value={field.value ?? ''} onValueChange={field.onChange}>
            <SelectTrigger id={id} className="w-full" aria-invalid={!!error}>
              <SelectValue placeholder="Scegli un ruolo" />
            </SelectTrigger>
            <SelectContent>
              {ROLES.map((role) => (
                <SelectItem key={role} value={role}>
                  {ROLE_LABELS[role]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      />
    </FormField>
  );
}

/** A failure that is not about one field, e.g. the last administrator (409). */
function FormError({ error }: { error?: HttpError | null }) {
  if (!error || error.errors) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {error.message}
    </p>
  );
}

function ResetPasswordDialog({
  user,
  onClose,
}: {
  user?: UserSummary;
  onClose: () => void;
}) {
  const [password, setPassword] = useState('');
  const { mutate, mutation } = useCustomMutation();
  const close = () => {
    setPassword('');
    mutation.reset();
    onClose();
  };
  const fieldError = mutation.error?.errors?.password;
  const fieldMessage = Array.isArray(fieldError)
    ? fieldError.join(' ')
    : undefined;

  return (
    <Dialog open={!!user} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-sm">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            mutate(
              {
                url: `/api/users/${user!.id}/password`,
                method: 'post',
                values: { password },
                successNotification: {
                  type: 'success',
                  message: 'Password reimpostata',
                  description: `Le sessioni aperte di ${user!.name} sono state chiuse.`,
                },
                errorNotification: false,
              },
              { onSuccess: close },
            );
          }}
        >
          <DialogHeader className="mb-4">
            <DialogTitle>Reimposta password</DialogTitle>
            <DialogDescription>
              {user?.name}: le sue sessioni aperte verranno chiuse. Comunica tu
              la nuova password.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <FormField
              id="reset-password"
              label="Nuova password"
              description="Da 8 a 128 caratteri."
              error={fieldMessage ? { message: fieldMessage } : undefined}
            >
              <InputPassword
                id="reset-password"
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={128}
                aria-invalid={!!fieldMessage}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </FormField>
            <FormError error={mutation.error} />
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" onClick={close}>
              Annulla
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              Reimposta
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeactivateDialog({
  user,
  onClose,
}: {
  user?: UserSummary;
  onClose: () => void;
}) {
  const { mutate, mutation } = useUpdate<UserSummary>();
  const close = () => {
    mutation.reset();
    onClose();
  };

  return (
    <Dialog open={!!user} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Disattivare {user?.name}?</DialogTitle>
          <DialogDescription>
            Non potrà più accedere e le sue sessioni aperte verranno chiuse.
            Puoi riattivarlo in seguito.
          </DialogDescription>
        </DialogHeader>
        <FormError error={mutation.error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            Annulla
          </Button>
          <Button
            variant="destructive"
            disabled={mutation.isPending}
            onClick={() =>
              mutate(
                {
                  resource: 'users',
                  id: user!.id,
                  values: { active: false },
                  successNotification: {
                    type: 'success',
                    message: `${user!.name} disattivato`,
                  },
                  errorNotification: false,
                },
                { onSuccess: close },
              )
            }
          >
            Disattiva
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
