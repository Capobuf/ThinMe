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
import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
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
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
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
    if (!name) return;
    if (profile) return void update.save({ ...values, name });
    setWarnWhen(false);
    create.mutate(
      {
        resource: 'profiles',
        values: { ...values, name },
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
