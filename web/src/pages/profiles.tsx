import {
  type HttpError,
  useCan,
  useCreate,
  useDelete,
  useOne,
  useWarnAboutChange,
} from '@refinedev/core';
import { useTable } from '@refinedev/react-table';
import type { ColumnDef } from '@tanstack/react-table';
import { MoreHorizontal, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ConfigFields, SaveError } from '@/components/config-editor';
import { useConfigSave } from '@/hooks/use-config';
import { FormField } from '@/components/form-field';
import { FormDialog } from '@/components/group-dialogs';
import { DataTable } from '@/components/refine-ui/data-table/data-table';
import { InputPassword } from '@/components/refine-ui/form/input-password';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { REQUIRED } from '@/lib/form-rules';
import { DEFAULT_CONFIG } from '../../../server/src/config/config-schema';
import type { ProfileSummary } from '../../../server/src/config/config.types';
import { useLiveDevices } from '../hooks/use-live-devices';
import { DateTime, StaleNotice } from './devices';

/** Profili (UI.md §5.7): reusable configurations; admins change them, other roles read. */
export function Profiles() {
  const live = useLiveDevices();
  const { data: access } = useCan({ resource: 'profiles', action: 'edit' });
  const [deleting, setDeleting] = useState<ProfileSummary>();
  const columns = useMemo<ColumnDef<ProfileSummary>[]>(
    () => [
      {
        id: 'name',
        header: 'Nome',
        cell: ({ row }) => (
          <Link
            to={`/profiles/${row.original.id}`}
            className="font-medium hover:underline"
          >
            {row.original.name}
          </Link>
        ),
      },
      {
        id: 'description',
        header: 'Descrizione',
        size: 320,
        cell: ({ row }) => row.original.description || '—',
      },
      { id: 'groupCount', accessorKey: 'groupCount', header: 'Gruppi' },
      { id: 'deviceCount', accessorKey: 'deviceCount', header: 'Dispositivi' },
      {
        id: 'updatedAt',
        header: 'Ultima modifica',
        cell: ({ row }) => <DateTime value={row.original.updatedAt} />,
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Azioni</span>,
        size: 56,
        cell: ({ row, table }) => {
          const remove = table.options.meta as typeof setDeleting | undefined;
          return (
            remove && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Azioni per ${row.original.name}`}
                  >
                    <MoreHorizontal aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => remove(row.original)}
                  >
                    Elimina
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          );
        },
      },
    ],
    [],
  );
  const table = useTable<ProfileSummary>({
    columns,
    meta: access?.can ? setDeleting : undefined,
    enableSorting: false,
    refineCoreProps: {
      resource: 'profiles',
      pagination: { mode: 'off' },
      filters: { mode: 'off' },
      syncWithLocation: false,
    },
  });

  return (
    <ListView>
      <ListViewHeader
        title="Profili"
        actions={
          access?.can && (
            <Button asChild>
              <Link to="/profiles/new">
                <Plus aria-hidden />
                Nuovo profilo
              </Link>
            </Button>
          )
        }
      />
      <StaleNotice live={live} />
      <DataTable
        table={table}
        paginated={false}
        empty="Nessun profilo. Un profilo è la configurazione che si assegna ai gruppi di dispositivi."
      />
      {deleting && (
        <DeleteProfileDialog
          profile={deleting}
          onClose={() => setDeleting(undefined)}
        />
      )}
    </ListView>
  );
}

function DeleteProfileDialog({
  profile,
  onClose,
}: {
  profile: ProfileSummary;
  onClose: () => void;
}) {
  const { mutate, mutation } = useDelete<ProfileSummary, HttpError>();
  return (
    <FormDialog
      title={`Eliminare ${profile.name}?`}
      description="Si elimina solo un profilo che nessun gruppo assegna."
      action="Elimina"
      destructive
      pending={mutation.isPending}
      error={mutation.error}
      onSubmit={() =>
        mutate(
          {
            resource: 'profiles',
            id: profile.id,
            successNotification: {
              type: 'success',
              message: 'Profilo eliminato',
            },
            errorNotification: false,
          },
          { onSuccess: onClose },
        )
      }
      onClose={onClose}
    />
  );
}

/** Editor profilo (UI.md §5.8), also at /profiles/new. */
export function ProfileEdit() {
  const { id } = useParams();
  const { query } = useOne<ProfileSummary, HttpError>({
    resource: 'profiles',
    id: id ?? '',
    queryOptions: { enabled: !!id },
  });
  const profile = query.data?.data;

  return (
    <ListView>
      <ListViewHeader
        title={id ? (profile?.name ?? 'Profilo') : 'Nuovo profilo'}
      />
      {query.isError ? (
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
      ) : id && !profile ? (
        <Skeleton className="h-64 max-w-xl" />
      ) : (
        // A saved profile comes back with a new date: the form starts again from it, not dirty.
        <ProfileForm key={profile?.updatedAt} profile={profile} />
      )}
    </ListView>
  );
}

function ProfileForm({ profile }: { profile?: ProfileSummary }) {
  const navigate = useNavigate();
  const { data: access } = useCan({ resource: 'profiles', action: 'edit' });
  const readOnly = !access?.can;
  const initial = {
    name: profile?.name ?? '',
    description: profile?.description ?? '',
    config: profile?.config ?? DEFAULT_CONFIG,
  };
  const [values, setValues] = useState(initial);
  const [nameError, setNameError] = useState<string>();
  // Typed passwords only: the profile tells whether one is set, never what it is.
  const [passwords, setPasswords] = useState({ admin: '', user: '' });
  const [passwordErrors, setPasswordErrors] = useState<{
    admin?: string;
    user?: string;
  }>({});
  const passwordMode = values.config['session.autologin'] === false;
  const dirty =
    JSON.stringify(values) !== JSON.stringify(initial) ||
    !!passwords.admin ||
    !!passwords.user;
  const { setWarnWhen } = useWarnAboutChange();
  useEffect(() => {
    setWarnWhen(dirty);
    return () => setWarnWhen(false);
  }, [dirty, setWarnWhen]);

  const create = useCreate<ProfileSummary, HttpError>();
  const update = useConfigSave(`profiles/${profile?.id}`);
  const error = profile ? update.error : (create.mutation.error ?? undefined);
  const fieldErrors = error?.errors as Record<string, string[]> | undefined;
  const nameMessage = nameError ?? fieldErrors?.name?.[0];
  const submit = () => {
    const name = values.name.trim();
    setNameError(name ? undefined : 'Campo obbligatorio.');
    const errors = {
      admin: passwordError(passwords.admin, 12, !profile?.adminPasswordSet),
      user: passwordError(
        passwords.user,
        8,
        passwordMode && !profile?.userPasswordSet,
      ),
    };
    setPasswordErrors(errors);
    if (!name || errors.admin || errors.user) return;
    const secrets = {
      ...(passwords.admin && { adminPassword: passwords.admin }),
      ...(passwords.user && { userPassword: passwords.user }),
    };
    if (profile) return void update.save({ ...values, name, ...secrets });
    setWarnWhen(false);
    create.mutate(
      {
        resource: 'profiles',
        values: { ...values, name, ...secrets },
        successNotification: { type: 'success', message: 'Profilo creato' },
        errorNotification: false,
      },
      {
        onSuccess: () => void navigate('/profiles'),
        // Still unsaved: leaving the page asks again.
        onError: () => setWarnWhen(true),
      },
    );
  };

  return (
    <form
      noValidate
      className="max-w-xl"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <FieldGroup>
        {profile && (
          <p className="text-sm text-muted-foreground">
            Assegnato a{' '}
            {profile.groupCount === 1
              ? '1 gruppo'
              : `${profile.groupCount} gruppi`}
            , in uso su{' '}
            {profile.deviceCount === 1
              ? '1 dispositivo'
              : `${profile.deviceCount} dispositivi`}
            .
          </p>
        )}
        <FormField
          id="profile-name"
          label="Nome"
          error={nameMessage ? { message: nameMessage } : undefined}
        >
          <Input
            id="profile-name"
            autoComplete="off"
            maxLength={100}
            readOnly={readOnly}
            aria-invalid={!!nameMessage}
            value={values.name}
            onChange={(event) =>
              setValues({ ...values, name: event.target.value })
            }
          />
        </FormField>
        <FormField id="profile-description" label="Descrizione">
          <Input
            id="profile-description"
            autoComplete="off"
            maxLength={200}
            readOnly={readOnly}
            value={values.description}
            onChange={(event) =>
              setValues({ ...values, description: event.target.value })
            }
          />
        </FormField>
        <ConfigFields
          values={values.config}
          onChange={(config) => setValues({ ...values, config })}
          errors={fieldErrors}
          readOnly={readOnly}
        />
        <PasswordField
          id="profile-admin-password"
          label="Password dell’amministratore locale"
          description="Comune ai dispositivi del profilo; il server ne conserva solo l’hash. Si applica all’adozione e quando la cambi, mai a ogni sincronizzazione. Almeno 12 caratteri."
          isSet={!!profile?.adminPasswordSet}
          readOnly={readOnly}
          value={passwords.admin}
          onChange={(admin) => setPasswords({ ...passwords, admin })}
          error={passwordErrors.admin ?? fieldErrors?.adminPassword?.[0]}
        />
        <PasswordField
          id="profile-user-password"
          label="Password dell’account operativo"
          description={`Per l’accesso senza autologin${passwordMode ? '' : ', se un gruppo o un dispositivo lo disattiva'}. Si applica all’adozione e quando la cambi; con il cambio al primo accesso l’utente ne sceglie una sua. Almeno 8 caratteri.`}
          isSet={!!profile?.userPasswordSet}
          readOnly={readOnly}
          value={passwords.user}
          onChange={(user) => setPasswords({ ...passwords, user })}
          error={passwordErrors.user ?? fieldErrors?.userPassword?.[0]}
        />
        <SaveError error={error} />
        {readOnly ? (
          <p className="text-sm text-muted-foreground">
            Solo un amministratore può modificare i profili.
          </p>
        ) : (
          <div className="flex gap-2">
            <Button
              type="submit"
              disabled={
                create.mutation.isPending ||
                update.pending ||
                (!!profile && !dirty)
              }
            >
              {profile ? 'Salva' : 'Crea profilo'}
            </Button>
            <Button variant="outline" asChild>
              <Link to="/profiles">Annulla</Link>
            </Button>
          </div>
        )}
      </FieldGroup>
      {update.dialog}
    </form>
  );
}

function passwordError(value: string, min: number, required: boolean) {
  if (!value) return required ? REQUIRED : undefined;
  return value.length < min ? `Almeno ${min} caratteri.` : undefined;
}

/**
 * A profile password (UI.md §4.4): never shown or sent back. Once set it changes only on request, and a
 * new one is set again on every device of the profile.
 */
function PasswordField({
  id,
  label,
  description,
  isSet,
  readOnly,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  description: string;
  isSet: boolean;
  readOnly: boolean;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const [changing, setChanging] = useState(!isSet);
  if (readOnly || !changing) {
    return (
      <Field>
        <FieldLabel>{label}</FieldLabel>
        <div className="flex items-center gap-3 text-sm">
          <span>{isSet ? 'Impostata' : 'Non impostata'}</span>
          {!readOnly && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setChanging(true)}
            >
              Cambia
            </Button>
          )}
        </div>
        <FieldDescription>{description}</FieldDescription>
      </Field>
    );
  }
  return (
    <FormField
      id={id}
      label={label}
      description={description}
      error={error ? { message: error } : undefined}
    >
      <div className="flex gap-2">
        <div className="flex-1">
          <InputPassword
            id={id}
            autoComplete="new-password"
            maxLength={128}
            aria-invalid={!!error}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
        {isSet && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onChange('');
              setChanging(false);
            }}
          >
            Non cambiare
          </Button>
        )}
      </div>
    </FormField>
  );
}
