import {
  type HttpError,
  useCreate,
  useDelete,
  useList,
  useUpdate,
} from '@refinedev/core';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';
import { ConfigFields, ConfigRow, SaveError } from '@/components/config-editor';
import { useConfigSave, useConfiguration } from '@/hooks/use-config';
import { FormField } from '@/components/form-field';
import { GroupSelect } from '@/components/groups';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  GroupSummary,
  ProfileSummary,
} from '../../../server/src/config/config.types';
import type { PolicyMode } from '../../../server/src/config/resolver';

// Each dialog is mounted while it is open, so its state starts from the group it was opened for.
export function FormDialog({
  title,
  description,
  action,
  destructive,
  pending,
  disabled,
  error,
  onSubmit,
  onClose,
  className,
  children,
}: {
  title: string;
  description?: ReactNode;
  action: string;
  destructive?: boolean;
  pending: boolean;
  disabled?: boolean;
  error?: HttpError | null;
  onSubmit: () => void;
  onClose: () => void;
  /** Of the dialog, e.g. a wider one with a fixed height for the configuration editor. */
  className?: string;
  children?: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className={cn('max-h-[85vh] overflow-y-auto sm:max-w-lg', className)}
      >
        <form
          noValidate
          // Fills a dialog given a fixed height, so the footer stays at its bottom.
          className="flex flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <DialogHeader className="mb-4">
            <DialogTitle>{title}</DialogTitle>
            {description && (
              <DialogDescription>{description}</DialogDescription>
            )}
          </DialogHeader>
          <FieldGroup className="flex-1">
            {children}
            <SaveError error={error ?? undefined} />
          </FieldGroup>
          {/* Pinned over the dialog padding (-bottom-4) and opaque: Salva stays reachable. */}
          <DialogFooter className="sticky -bottom-4 mt-6 bg-muted">
            <Button type="button" variant="outline" onClick={onClose}>
              Annulla
            </Button>
            <Button
              type="submit"
              variant={destructive ? 'destructive' : 'default'}
              disabled={pending || disabled}
            >
              {action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** New subgroup of `parent`, or a new name for `group`. */
export function GroupNameDialog({
  parent,
  group,
  onClose,
}: {
  parent?: GroupSummary;
  group?: GroupSummary;
  onClose: () => void;
}) {
  const [name, setName] = useState(group?.name ?? '');
  const create = useCreate<GroupSummary, HttpError>();
  const update = useUpdate<GroupSummary, HttpError>();
  const { mutation } = group ? update : create;
  const options = {
    resource: 'groups',
    successNotification: false,
    errorNotification: false,
  } as const;

  return (
    <FormDialog
      title={group ? `Rinomina ${group.name}` : 'Nuovo sottogruppo'}
      description={parent && `In ${parent.name}.`}
      action={group ? 'Rinomina' : 'Crea gruppo'}
      pending={mutation.isPending}
      disabled={!name.trim()}
      error={mutation.error}
      onSubmit={() =>
        group
          ? update.mutate(
              { ...options, id: group.id, values: { name: name.trim() } },
              { onSuccess: onClose },
            )
          : create.mutate(
              {
                ...options,
                values: { name: name.trim(), parentId: parent!.id },
              },
              { onSuccess: onClose },
            )
      }
      onClose={onClose}
    >
      <FormField id="group-name" label="Nome">
        <Input
          id="group-name"
          autoComplete="off"
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Moves a group (`groups/<id>`, field parentId) or a device (`devices/<id>/configuration`, groupId). */
export function MoveDialog({
  name,
  path,
  field,
  current,
  exclude,
  groups,
  onClose,
}: {
  name: string;
  path: string;
  field: 'parentId' | 'groupId';
  current: string;
  exclude?: Set<string>;
  groups: GroupSummary[];
  onClose: () => void;
}) {
  const [target, setTarget] = useState(current);
  const { save, pending, error, dialog } = useConfigSave(path, onClose);
  return (
    <>
      <FormDialog
        title={`Sposta ${name}`}
        description="La configurazione viene ricalcolata per la nuova posizione; sul dispositivo non viene cancellato nulla."
        action="Sposta"
        pending={pending}
        disabled={target === current}
        error={error}
        onSubmit={() => void save({ [field]: target })}
        onClose={onClose}
      >
        <FormField id="move-target" label="Destinazione">
          <GroupSelect
            id="move-target"
            groups={groups}
            value={target}
            onChange={setTarget}
            exclude={exclude}
          />
        </FormField>
      </FormDialog>
      {dialog}
    </>
  );
}

const POLICY_LABELS: Record<PolicyMode, string> = {
  INHERIT: 'Eredita dal gruppo superiore',
  ASSIGN: 'Assegna un profilo',
  NONE: 'Nessun profilo (interrompe l’ereditarietà)',
};

/** Policy of a group and its overrides, with the shared editor (UI.md §5.9). */
export function ConfigureGroupDialog({
  group,
  onClose,
}: {
  group: GroupSummary;
  onClose: () => void;
}) {
  const [policyMode, setPolicyMode] = useState(group.policyMode);
  const [profileId, setProfileId] = useState(group.profileId ?? undefined);
  const [overrides, setOverrides] = useState(group.overrides);
  const profiles = useList<ProfileSummary>({
    resource: 'profiles',
    pagination: { mode: 'off' },
  });
  const incomplete = policyMode === 'ASSIGN' && !profileId;
  // What the group would inherit with the policy chosen here, computed by the server.
  const configuration = useConfiguration(
    `groups/${group.id}`,
    incomplete
      ? undefined
      : {
          policyMode,
          profileId: policyMode === 'ASSIGN' ? profileId : undefined,
        },
  );
  const { save, pending, error, dialog } = useConfigSave(
    `groups/${group.id}`,
    onClose,
  );
  const modes = (Object.keys(POLICY_LABELS) as PolicyMode[]).filter(
    (mode) => group.parentId !== null || mode !== 'INHERIT',
  );

  return (
    <>
      <FormDialog
        title={`Configura ${group.name}`}
        action="Salva"
        pending={pending}
        disabled={incomplete}
        error={error}
        // Fixed height: switching the editor's sections must not resize the dialog.
        className="h-[min(85vh,56rem)] sm:max-w-5xl"
        onSubmit={() =>
          void save({
            policyMode,
            ...(policyMode === 'ASSIGN' && { profileId }),
            overrides,
          })
        }
        onClose={onClose}
      >
        <SaveError error={configuration.error ?? undefined} />
        {!configuration.data && !configuration.error ? (
          <Skeleton className="h-64" />
        ) : (
          <ConfigFields
            values={overrides}
            onChange={setOverrides}
            // A profile still to choose: nothing is inherited yet.
            inherited={
              incomplete || !configuration.data
                ? null
                : configuration.data.inherited
            }
            own="questo gruppo"
            errors={error?.errors as Record<string, string[]> | undefined}
            general={
              <FieldGroup className="gap-5">
                <ConfigRow id="group-policy" label="Profilo">
                  <Select
                    value={policyMode}
                    onValueChange={(mode) => setPolicyMode(mode as PolicyMode)}
                  >
                    <SelectTrigger id="group-policy" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {modes.map((mode) => (
                        <SelectItem key={mode} value={mode}>
                          {POLICY_LABELS[mode]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </ConfigRow>
                {policyMode === 'ASSIGN' && (
                  <ConfigRow
                    id="group-profile"
                    label="Profilo assegnato"
                    error={
                      (error?.errors as Record<string, string[]> | undefined)
                        ?.profileId?.[0]
                    }
                    description={
                      profiles.result.data.length === 0 &&
                      !profiles.query.isLoading ? (
                        <>
                          Nessun profilo: creane uno in{' '}
                          <Link to="/profiles" className="underline">
                            Profili
                          </Link>
                          .
                        </>
                      ) : (
                        'Apre una catena nuova: le personalizzazioni dei gruppi superiori non si applicano.'
                      )
                    }
                  >
                    <Select value={profileId} onValueChange={setProfileId}>
                      <SelectTrigger id="group-profile" className="w-full">
                        <SelectValue placeholder="Scegli un profilo" />
                      </SelectTrigger>
                      <SelectContent>
                        {profiles.result.data.map((profile) => (
                          <SelectItem key={profile.id} value={profile.id}>
                            {profile.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </ConfigRow>
                )}
              </FieldGroup>
            }
          />
        )}
      </FormDialog>
      {dialog}
    </>
  );
}

export function DeleteGroupDialog({
  group,
  onClose,
}: {
  group: GroupSummary;
  onClose: () => void;
}) {
  const { mutate, mutation } = useDelete<GroupSummary, HttpError>();
  return (
    <FormDialog
      title={`Eliminare ${group.name}?`}
      description="Si elimina solo un gruppo vuoto: sposta prima sottogruppi e dispositivi."
      action="Elimina"
      destructive
      pending={mutation.isPending}
      error={mutation.error}
      onSubmit={() =>
        mutate(
          {
            resource: 'groups',
            id: group.id,
            successNotification: {
              type: 'success',
              message: 'Gruppo eliminato',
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
