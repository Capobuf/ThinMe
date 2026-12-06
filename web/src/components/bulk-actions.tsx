import {
  type HttpError,
  useCustomMutation,
  useUpdateMany,
} from '@refinedev/core';
import { Monitor } from 'lucide-react';
import { useState } from 'react';
import { FormField } from '@/components/form-field';
import { FormDialog } from '@/components/group-dialogs';
import { GroupSelect } from '@/components/groups';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from '@/components/ui/field';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useConfigSave } from '@/hooks/use-config';
import { cn } from '@/lib/utils';
import { ADOPTION, MANAGED, PRESENCE, adoption } from '@/lib/presence';
import type {
  BulkActivityRef,
  BulkType,
} from '../../../server/src/activities/activities.types';
import type { GroupSummary } from '../../../server/src/config/config.types';
import type { DeviceSummary } from '../../../server/src/devices/devices.types';

type Action = 'move' | BulkType | 'remove';

const ACTIONS: Record<
  Action,
  {
    title: string;
    description: string;
    /** Of the submit button, before the number of devices. */
    verb: string;
    requested?: string;
    /** Shown before confirming: what the operator loses. */
    warning?: string;
  }
> = {
  move: {
    title: 'Sposta in un gruppo',
    description: 'Configurazione ricalcolata, nulla cancellato.',
    verb: 'Sposta',
  },
  config_apply: {
    title: 'Sincronizza',
    description: 'Applica di nuovo la configurazione.',
    verb: 'Sincronizza',
    requested: 'Sincronizzazione richiesta',
  },
  inventory_refresh: {
    title: 'Aggiorna inventario',
    description: 'Rileva di nuovo hardware e rete.',
    verb: 'Aggiorna l’inventario di',
    requested: 'Aggiornamento dell’inventario richiesto',
  },
  agent_restart: {
    title: 'Riavvia agent',
    description: 'La sessione e l’RDP continuano.',
    verb: 'Riavvia l’agent di',
    requested: 'Riavvio dell’agent richiesto',
  },
  reboot: {
    title: 'Riavvia',
    description: 'Interrompe sessione e RDP.',
    verb: 'Riavvia',
    requested: 'Riavvio richiesto',
    warning:
      'I dispositivi si riavviano subito: la sessione dell’account operativo e la connessione RDP si interrompono e il lavoro non salvato va perso.',
  },
  shutdown: {
    title: 'Spegni',
    description: 'Si riaccendono solo sul posto.',
    verb: 'Spegni',
    requested: 'Spegnimento richiesto',
    warning:
      'I dispositivi si spengono subito: la sessione dell’account operativo e la connessione RDP si interrompono e il lavoro non salvato va perso. Si riaccendono solo sul posto.',
  },
  remove: {
    title: 'Rimuovi',
    description: 'Non più gestiti; lo storico resta.',
    verb: 'Rimuovi',
    warning:
      'Non saranno più gestiti da ThinMe: le loro credenziali smettono di funzionare e spariscono dalla lista; lo storico resta. Sui PC non viene cancellato nulla. Per gestirne uno di nuovo serve una nuova installazione da adottare.',
  },
};

const count = (n: number) => `${n} ${n === 1 ? 'dispositivo' : 'dispositivi'}`;

/** Why a device is left out, with the server's own checks; the server checks again when it is sent. */
function exclusion(
  device: DeviceSummary,
  action: Action,
  target?: string,
): string | undefined {
  if (action === 'move') {
    return device.groupId === target ? 'già nel gruppo' : undefined;
  }
  // A device in use is not removed: only the ones not connected now.
  if (action === 'remove') {
    if (![...MANAGED, 'revoked'].includes(device.enrollment)) {
      return ADOPTION[adoption(device.enrollment)].label.toLowerCase();
    }
    return device.presence === 'online' ? 'online' : undefined;
  }
  if (device.enrollment !== 'adopted') {
    // Taken in charge shows as Adottato: what it lacks is the prepared workstation.
    return MANAGED.includes(device.enrollment)
      ? 'da configurare'
      : ADOPTION[adoption(device.enrollment)].label.toLowerCase();
  }
  if (device.presence !== 'online') return 'offline';
  if (action !== 'config_apply' && !device.capabilities.includes(action)) {
    return 'agent da aggiornare';
  }
}

/**
 * Azioni massive (#64, UI.md §5.3): one action for the devices selected in the list, each shown with what it will
 * get. Only the ones that can run it are sent, as listed at the confirmation; outcomes per device in Attività.
 */
export function BulkActionsDialog({
  devices,
  groups,
  canEdit,
  canCommand,
  onDone,
  onClose,
}: {
  devices: DeviceSummary[];
  groups: GroupSummary[];
  /** Admins: Sposta and Rimuovi. */
  canEdit: boolean;
  /** Admins and technicians: the commands. */
  canCommand: boolean;
  /** After a request the server accepted: the selection is cleared. */
  onDone: () => void;
  onClose: () => void;
}) {
  // Only what the role allows and at least one selected device can receive now (live: presence changes it).
  const actions = (Object.keys(ACTIONS) as Action[]).filter(
    (a) =>
      (a === 'move' || a === 'remove' ? canEdit : canCommand) &&
      devices.some((d) => !exclusion(d, a)),
  );
  const [chosen, setAction] = useState<Action>();
  const action = chosen && actions.includes(chosen) ? chosen : actions[0];
  const [target, setTarget] = useState<string>();
  const command = useCustomMutation<BulkActivityRef>();
  const move = useConfigSave(`groups/${target}/devices`, onDone);
  const remove = useUpdateMany<DeviceSummary, HttpError>();
  if (!action) {
    return (
      <FormDialog
        title="Azioni sui dispositivi selezionati"
        action="Nessuna azione"
        pending={false}
        disabled
        onSubmit={onClose}
        onClose={onClose}
      >
        <p className="text-sm text-muted-foreground">
          Nessuna azione disponibile per i dispositivi selezionati: i comandi
          richiedono un dispositivo adottato e online, la rimozione uno non
          collegato.
        </p>
      </FormDialog>
    );
  }
  const copy = ACTIONS[action];
  const ready = devices.filter((d) => !exclusion(d, action, target));
  const groupName = (id: string) => groups.find((g) => g.id === id)?.name;

  return (
    <>
      <FormDialog
        title="Azioni sui dispositivi selezionati"
        description="Un’azione, applicata a ogni dispositivo dell’elenco che può riceverla."
        action={`${copy.verb} ${count(ready.length)}`}
        destructive={!!copy.warning}
        pending={
          move.pending ||
          command.mutation.isPending ||
          remove.mutation.isPending
        }
        disabled={ready.length === 0 || (action === 'move' && !target)}
        error={
          action === 'move'
            ? move.error
            : action === 'remove'
              ? remove.mutation.error
              : (command.mutation.error as HttpError | null)
        }
        onSubmit={() => {
          const deviceIds = ready.map((d) => d.id);
          if (action === 'move') return void move.save({ deviceIds });
          // One request per device, as from its row: the list (SSE) shows each one gone.
          if (action === 'remove') {
            return remove.mutate(
              {
                resource: 'devices',
                ids: deviceIds,
                values: { enrollment: 'removed' },
                successNotification: {
                  type: 'success',
                  message: `${count(deviceIds.length)} rimoss${deviceIds.length === 1 ? 'o' : 'i'}`,
                },
                errorNotification: false,
              },
              { onSuccess: onDone },
            );
          }
          command.mutate(
            {
              url: '/api/activities',
              method: 'post',
              values: { type: action, deviceIds },
              successNotification: (response) => {
                const { skipped } = response!.data;
                return {
                  type: 'success',
                  message: `${copy.requested} per ${count(deviceIds.length - skipped.length)}`,
                  // Changed since the dialog listed them, e.g. gone offline: the first reason, the rest in each row.
                  description:
                    (skipped.length
                      ? `${count(skipped.length)} esclus${skipped.length === 1 ? 'o' : 'i'} all’invio: ${skipped[0]!.reason} `
                      : '') + 'Gli esiti compaiono nelle attività.',
                };
              },
              errorNotification: false,
            },
            { onSuccess: onDone },
          );
        }}
        onClose={onClose}
        className="sm:max-w-xl"
      >
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="font-medium">Dispositivi selezionati</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {ready.length === devices.length
                ? count(devices.length)
                : `${ready.length} di ${devices.length}`}
            </span>
          </div>
          <ul
            aria-label="Dispositivi selezionati"
            className="max-h-36 divide-y overflow-y-auto rounded-lg border"
          >
            {devices.map((device) => {
              const reason = exclusion(device, action, target);
              return (
                <li
                  key={device.id}
                  className="flex items-center gap-2 px-3 py-2 text-sm"
                >
                  <Monitor
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate font-medium',
                      reason && 'text-muted-foreground line-through',
                    )}
                  >
                    {device.name}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {reason
                      ? `Escluso: ${reason}`
                      : action === 'move'
                        ? groupName(device.groupId)
                        : PRESENCE[device.presence].label}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
        <FieldSet>
          <FieldLegend variant="label">Azione</FieldLegend>
          <RadioGroup
            value={action}
            onValueChange={(value) => setAction(value as Action)}
            className="sm:grid-cols-2"
          >
            {actions.map((a) => (
              <FieldLabel key={a} htmlFor={`bulk-${a}`}>
                <Field orientation="horizontal">
                  <RadioGroupItem value={a} id={`bulk-${a}`} />
                  <FieldContent>
                    <FieldTitle>{ACTIONS[a].title}</FieldTitle>
                    <FieldDescription>
                      {ACTIONS[a].description}
                    </FieldDescription>
                  </FieldContent>
                </Field>
              </FieldLabel>
            ))}
          </RadioGroup>
        </FieldSet>
        {action === 'move' && (
          <FormField id="bulk-target" label="Sposta in">
            <GroupSelect
              id="bulk-target"
              groups={groups}
              value={target}
              onChange={setTarget}
            />
          </FormField>
        )}
        {copy.warning && (
          <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
            {copy.warning}
          </p>
        )}
      </FormDialog>
      {move.dialog}
    </>
  );
}
