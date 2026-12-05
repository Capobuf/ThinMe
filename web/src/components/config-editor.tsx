import { type HttpError, useCustomMutation } from '@refinedev/core';
import { useState } from 'react';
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
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { FIELD_LABELS, showValue } from '@/lib/config';
import { cn } from '@/lib/utils';
import {
  type ConfigValue,
  type ConfigValues,
  FIELDS,
  SECTIONS,
} from '../../../server/src/config/config-schema';
import type {
  AssetRef,
  DeviceImpact,
} from '../../../server/src/config/config.types';
import type { Sourced } from '../../../server/src/config/resolver';

const ORIGIN = { profile: 'profilo', group: 'gruppo', device: 'dispositivo' };

/**
 * The one editor of configuration fields (UI.md §5.8–5.9), rendered from the server's schema.
 * Without `inherited` it edits a profile: every field has a value. With it, it edits the overrides of a
 * group or device: a field shows the inherited value and its origin until it is customised; `null` means
 * the node has no profile.
 */
export function ConfigFields({
  values,
  onChange,
  inherited,
  own,
  errors,
  readOnly,
}: {
  values: ConfigValues;
  onChange: (values: ConfigValues) => void;
  inherited?: Record<string, Sourced> | null;
  /** How an override made here is called, e.g. "questo gruppo". */
  own?: string;
  errors?: Record<string, string[]>;
  readOnly?: boolean;
}) {
  const overriding = inherited !== undefined;
  const effective: ConfigValues = {
    ...Object.fromEntries(
      Object.entries(inherited ?? {}).map(([key, { value }]) => [key, value]),
    ),
    ...values,
  };
  const reset = (key: string) =>
    onChange(
      Object.fromEntries(Object.entries(values).filter(([k]) => k !== key)),
    );

  return (
    <div className="flex flex-col gap-6">
      {inherited === null && (
        <p role="status" className="rounded-lg border px-4 py-3 text-sm">
          Senza profilo: nessuna configurazione da applicare. Le
          personalizzazioni restano salvate e valgono quando un gruppo superiore
          assegna un profilo.
        </p>
      )}
      {Object.entries(SECTIONS).map(([section, title]) => (
        <section key={section} className="flex flex-col gap-4">
          <h2 className="text-base font-medium">{title}</h2>
          {FIELDS.filter((field) => field.section === section).map((field) => {
            const customised = field.key in values;
            if (
              field.appliesWhen &&
              !field.appliesWhen(effective) &&
              !(overriding && customised)
            ) {
              return null;
            }
            const id = `config-${field.key}`;
            const source = inherited?.[field.key];
            const value = customised ? values[field.key] : source?.value;
            const disabled = readOnly || (overriding && !customised);
            const set = (next: ConfigValue) =>
              onChange({ ...values, [field.key]: next });
            const error = errors?.[field.key]?.[0];
            return (
              <Field key={field.key} data-invalid={error ? true : undefined}>
                <div className="flex items-center justify-between gap-4">
                  <FieldLabel htmlFor={id}>{field.label}</FieldLabel>
                  {overriding && !readOnly && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`${customised ? 'Ripristina ereditarietà' : 'Personalizza'}: ${field.label}`}
                      onClick={() =>
                        customised
                          ? reset(field.key)
                          : set(source?.value ?? field.default)
                      }
                    >
                      {customised ? 'Ripristina ereditarietà' : 'Personalizza'}
                    </Button>
                  )}
                </div>
                {typeof field.default === 'boolean' ? (
                  <Switch
                    id={id}
                    checked={value === true}
                    disabled={disabled}
                    aria-invalid={!!error}
                    onCheckedChange={set}
                  />
                ) : field.options ? (
                  <Select
                    value={value as string | undefined}
                    disabled={disabled}
                    onValueChange={set}
                  >
                    <SelectTrigger
                      id={id}
                      className="w-full"
                      aria-invalid={!!error}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(field.options).map(([option, label]) => (
                        <SelectItem key={option} value={option}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : field.image ? (
                  <ImageField
                    id={id}
                    label={field.label}
                    value={(value as string | undefined) ?? ''}
                    disabled={disabled}
                    invalid={!!error}
                    onChange={set}
                  />
                ) : field.multiline ? (
                  <Textarea
                    id={id}
                    value={(value as string | undefined) ?? ''}
                    disabled={disabled}
                    rows={6}
                    spellCheck={false}
                    className="max-h-64 font-mono text-xs"
                    aria-invalid={!!error}
                    onChange={(event) => set(event.target.value)}
                  />
                ) : (
                  <Input
                    id={id}
                    value={(value as string | undefined) ?? ''}
                    disabled={disabled}
                    autoComplete="off"
                    aria-invalid={!!error}
                    onChange={(event) => set(event.target.value)}
                  />
                )}
                {overriding && (
                  <p
                    className={cn(
                      'text-sm',
                      customised ? 'font-medium' : 'text-muted-foreground',
                    )}
                  >
                    {customised
                      ? `Personalizzato su ${own}` +
                        (source
                          ? ` · valore ereditato: ${showValue(field.key, source.value)}`
                          : '')
                      : source
                        ? `${showValue(field.key, source.value)} · dal ${ORIGIN[source.origin.type]} ${source.origin.name}`
                        : 'Nessun valore'}
                  </p>
                )}
                {field.description && (
                  <FieldDescription>{field.description}</FieldDescription>
                )}
                <FieldError errors={error ? [{ message: error }] : undefined} />
              </Field>
            );
          })}
        </section>
      ))}
    </div>
  );
}

const MAX_IMAGE = 5 * 1024 * 1024;

/** An image field: the value is the SHA-256 of an image uploaded with POST /api/assets, '' for none. */
function ImageField({
  id,
  label,
  value,
  disabled,
  invalid,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  disabled: boolean;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  const { mutate, mutation } = useCustomMutation<AssetRef>();
  const [error, setError] = useState<string>();
  const upload = (file: File | undefined) => {
    if (!file) return;
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      setError('Scegli un’immagine PNG o JPEG.');
    } else if (file.size > MAX_IMAGE) {
      setError('L’immagine supera 5 MB.');
    } else {
      setError(undefined);
      mutate(
        {
          url: '/api/assets',
          method: 'post',
          values: file,
          config: { headers: { 'Content-Type': file.type } },
          successNotification: false,
          errorNotification: false,
        },
        {
          onSuccess: ({ data }) => onChange(data.sha256),
          onError: (failure) => setError(failure.message),
        },
      );
    }
  };
  return (
    <div className="flex flex-col gap-2">
      {value && (
        <img
          src={`/api/agent/assets/${value}`}
          alt={label}
          className="aspect-video w-48 rounded-md border object-cover"
        />
      )}
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="file"
          accept="image/png,image/jpeg"
          disabled={disabled || mutation.isPending}
          aria-invalid={invalid || !!error}
          onChange={(event) => {
            upload(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        {value && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => onChange('')}
          >
            Rimuovi
          </Button>
        )}
      </div>
      {mutation.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          Caricamento dell’immagine…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** Message of a failed save, unless the fields show it already. */
export function SaveError({ error }: { error?: HttpError }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {error.message}
    </p>
  );
}

const IMPACT = Object.fromEntries(
  FIELDS.filter((field) => field.impact).map((field) => [
    field.key,
    field.impact,
  ]),
);

/** When the changes reach the user; no line when they apply at once. */
function impactOf(device: DeviceImpact): string | undefined {
  const impacts = device.changes.map((change) => IMPACT[change.key]);
  if (impacts.includes('reboot')) return 'Effetto dopo il riavvio';
  if (impacts.includes('session')) {
    return 'Effetto dal prossimo accesso dell’account operativo (con l’accesso automatico: dopo il riavvio)';
  }
  return undefined;
}

/** What a save would change on which devices; shown by useConfigSave before saving. */
export function ImpactDialog({
  devices,
  again,
  pending,
  onCancel,
  onConfirm,
}: {
  devices: DeviceImpact[];
  again?: boolean;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const online = devices.filter((d) => d.presence === 'online').length;
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Confermare le modifiche?</DialogTitle>
          <DialogDescription>
            {again &&
              'La configurazione è stata modificata nel frattempo: questo è il nuovo effetto. '}
            Cambia la configurazione desiderata di{' '}
            {devices.length === 1
              ? '1 dispositivo'
              : `${devices.length} dispositivi`}{' '}
            ({online} online).
          </DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-72 flex-col gap-3 overflow-y-auto text-sm">
          {devices.map((device) => (
            <li key={device.id}>
              <span className="font-medium">{device.name}</span>
              <ul className="text-muted-foreground">
                {device.changes.length > 0 &&
                device.changes.every((change) => change.to === null) ? (
                  <li>
                    Resta senza profilo: conserva l'ultima configurazione
                    valida.
                  </li>
                ) : (
                  device.changes.map((change) => (
                    <li key={change.key}>
                      {FIELD_LABELS[change.key] ?? change.key}:{' '}
                      {showValue(change.key, change.from)} →{' '}
                      {showValue(change.key, change.to)}
                    </li>
                  ))
                )}
                {device.passwords && (
                  <li>Password degli account locali: impostate di nuovo</li>
                )}
                {impactOf(device) && <li>{impactOf(device)}</li>}
              </ul>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Annulla
          </Button>
          <Button disabled={pending} onClick={onConfirm}>
            Conferma
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
