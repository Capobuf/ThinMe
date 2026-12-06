import { type HttpError, useCustomMutation, useOne } from '@refinedev/core';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ConfigFields } from '@/components/config-editor';
import { FormField } from '@/components/form-field';
import { FormDialog } from '@/components/group-dialogs';
import { GroupSelect } from '@/components/groups';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useConfiguration } from '@/hooks/use-config';
import type { ActivityRef } from '../../../server/src/activities/activities.types';
import type {
  GroupSummary,
  ProfileSummary,
} from '../../../server/src/config/config.types';
import type { DeviceSummary } from '../../../server/src/devices/devices.types';

/**
 * Adotta (UI.md §5.4, SPEC §02): name, destination, preview of the effective configuration and the one
 * destructive confirmation. The server checks the same conditions again; the dialog only shows them first.
 */
export function AdoptDialog({
  device,
  groups,
  onClose,
}: {
  device: DeviceSummary;
  groups: GroupSummary[];
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [name, setName] = useState(device.name);
  const [groupId, setGroupId] = useState(device.groupId);
  const [confirmed, setConfirmed] = useState(false);
  const configuration = useConfiguration(`devices/${device.id}`, { groupId });
  const preview = configuration.data;
  const profileId = preview?.profile?.id;
  const profile = useOne<ProfileSummary>({
    resource: 'profiles',
    id: profileId ?? '',
    queryOptions: { enabled: !!profileId },
  }).result;
  const effective = {
    ...Object.fromEntries(
      Object.entries(preview?.inherited ?? {}).map(([k, { value }]) => [
        k,
        value,
      ]),
    ),
    ...preview?.overrides,
  };
  const passwordMode = effective['session.autologin'] === false;
  const { mutate, mutation } = useCustomMutation<ActivityRef>();
  const error = mutation.error as HttpError | null;
  const nameError = (error?.errors as Record<string, string[]> | undefined)
    ?.name?.[0];

  const blockers = [
    device.presence !== 'online' &&
      'Il dispositivo è offline: l’adozione parte solo con il dispositivo collegato.',
    !device.capabilities.includes('adoption') &&
      'L’agent di questo dispositivo non può eseguire l’adozione: serve l’agent installato come servizio su Ubuntu Desktop con GDM.',
    preview &&
      !preview.profile &&
      'La destinazione non ha un profilo: scegli un gruppo che ne riceve uno.',
    profile &&
      !profile.adminPasswordSet &&
      `Il profilo ${profile.name} non ha la password dell’amministratore locale.`,
    profile &&
      passwordMode &&
      !profile.userPasswordSet &&
      `Il profilo ${profile.name} non ha la password dell’account operativo, necessaria senza accesso automatico.`,
  ].filter((blocker) => typeof blocker === 'string');
  const ready = !!profile && blockers.length === 0;

  return (
    <FormDialog
      title={`Adotta ${device.name}`}
      description="Il dispositivo diventa a uso esclusivo ThinMe: riceve gli account e la configurazione del profilo, poi si riavvia."
      action="Adotta"
      destructive
      // Fixed height: switching the editor's sections must not resize the dialog.
      className="h-[min(85vh,56rem)] sm:max-w-3xl"
      pending={mutation.isPending}
      disabled={!ready || !confirmed || !name.trim()}
      error={error}
      onSubmit={() =>
        mutate(
          {
            url: `/api/devices/${device.id}/adopt`,
            method: 'post',
            values: { name: name.trim(), groupId },
            successNotification: {
              type: 'success',
              message: 'Adozione richiesta',
              description:
                'L’avanzamento reale compare nel dettaglio del dispositivo.',
            },
            errorNotification: false,
          },
          {
            onSuccess: () => {
              onClose();
              void navigate(`/devices/${device.id}`);
            },
          },
        )
      }
      onClose={onClose}
    >
      <FormField
        id="adopt-name"
        label="Nome"
        error={nameError ? { message: nameError } : undefined}
      >
        <Input
          id="adopt-name"
          autoComplete="off"
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </FormField>
      <FormField id="adopt-group" label="Destinazione">
        <GroupSelect
          id="adopt-group"
          groups={groups}
          value={groupId}
          onChange={setGroupId}
        />
      </FormField>
      {!preview ? (
        <Skeleton className="h-32" />
      ) : (
        preview.profile && (
          <div className="flex flex-col gap-4 rounded-lg border p-4">
            <div className="text-sm">
              <p className="font-medium">Profilo {preview.profile.name}</p>
              <p className="text-muted-foreground">
                {preview.assignedBy &&
                  `Assegnato da ${preview.assignedBy.name}. `}
                Password dell’amministratore locale{' '}
                {profile?.adminPasswordSet ? 'impostata' : 'non impostata'}
                {passwordMode &&
                  `, dell’account operativo ${profile?.userPasswordSet ? 'impostata' : 'non impostata'}`}
                .
              </p>
            </div>
            <ConfigFields
              values={preview.overrides}
              onChange={() => {}}
              inherited={preview.inherited}
              own="questo dispositivo"
              readOnly
            />
          </div>
        )
      )}
      {blockers.length > 0 && (
        <ul
          role="alert"
          className="flex flex-col gap-1 text-sm text-destructive"
        >
          {blockers.map((blocker) => (
            <li key={blocker}>{blocker}</li>
          ))}
        </ul>
      )}
      <div className="rounded-lg border border-destructive/40 p-4 text-sm">
        <p>
          Tutti gli account locali diversi da quelli del profilo vengono
          eliminati con home, file e profili dei browser, compreso l’account
          usato per l’installazione. Un account con lo stesso nome viene creato
          di nuovo, vuoto. I dati non sono recuperabili tramite ThinMe.
        </p>
        <p className="mt-2 text-muted-foreground">
          Non è una formattazione né una cancellazione sicura del disco. Avviene
          una sola volta, mai con le sincronizzazioni successive.
        </p>
      </div>
      <Field orientation="horizontal">
        <Checkbox
          id="adopt-confirm"
          checked={confirmed}
          onCheckedChange={(checked) => setConfirmed(checked === true)}
        />
        <FieldLabel htmlFor="adopt-confirm" className="font-normal">
          Ho capito: account e dati locali saranno eliminati
        </FieldLabel>
      </Field>
    </FormDialog>
  );
}
