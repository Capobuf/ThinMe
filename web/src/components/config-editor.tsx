import { type HttpError, useCustomMutation } from '@refinedev/core';
import { CircleAlert } from 'lucide-react';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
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
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { BY_KEY, FIELD_LABELS, showValue } from '@/lib/config';
import { cn } from '@/lib/utils';
import {
  type ConfigField,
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

const ORIGIN = { profile: 'Profilo', group: 'Gruppo', device: 'Dispositivo' };

type Category = 'general' | keyof typeof SECTIONS;
const CATEGORIES: Record<Category, string> = {
  general: 'Generale',
  ...SECTIONS,
};

/** Sub-headings inside a category, keyed by the field that opens each (fields keep the schema order). */
const SUBSECTIONS: Record<string, string> = {
  'session.autologin': 'Accesso',
  'session.userName': 'Account locali',
  'rdp.host': 'Server',
  'rdp.security': 'Sicurezza e certificato',
  'rdp.allMonitors': 'Sessione remota',
  'desktop.wallpaper': 'Aspetto',
  'desktop.keyboard': 'Lingua e area geografica',
  'desktop.screenOff': 'Schermo e alimentazione',
  'desktop.wifi': 'Autorizzazioni',
  'assist.mode': 'Accesso dalla console',
};

/** Category of an error key: a field's section; the profile's passwords, then name and policy. */
function categoryOf(key: string): Category {
  if (BY_KEY[key]) return BY_KEY[key].section;
  return key === 'adminPassword' || key === 'userPassword'
    ? 'session'
    : 'general';
}

/** A row of the editor: label, hints and error on the left, the control on the right. */
export function ConfigRow({
  id,
  label,
  hint,
  description,
  error,
  action,
  className,
  children,
}: {
  id?: string;
  label: string;
  hint?: ReactNode;
  description?: ReactNode;
  error?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Field
      orientation="horizontal"
      data-invalid={error ? true : undefined}
      className={className}
    >
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {hint}
        {description && <FieldDescription>{description}</FieldDescription>}
        <FieldError errors={error ? [{ message: error }] : undefined} />
      </FieldContent>
      <div className="flex w-1/2 max-w-80 shrink-0 justify-end">{children}</div>
      {action}
    </Field>
  );
}

/**
 * The one editor of configuration fields (UI.md §5.8–5.9), rendered from the server's schema by category.
 * Without `inherited` it edits a profile: every field has a value. With it, it edits the overrides of a
 * group or device: a field shows the inherited value and its origin until it is customised; `null` means
 * the node has no profile. `general` is the first category (name, policy); `credentials` close Sessione.
 * Every category stays mounted, so drafts and typed passwords survive a change of category.
 */
export function ConfigFields({
  values,
  onChange,
  inherited,
  own,
  errors,
  readOnly,
  general,
  credentials,
}: {
  values: ConfigValues;
  onChange: (values: ConfigValues) => void;
  inherited?: Record<string, Sourced> | null;
  /** Where an override made here lives, e.g. "questo gruppo". */
  own?: string;
  /** By field key; a new object after every failed save, which then shows and focuses the first error. */
  errors?: Record<string, string[]>;
  readOnly?: boolean;
  general?: ReactNode;
  credentials?: ReactNode;
}) {
  const overriding = inherited !== undefined;
  const categories = (Object.keys(CATEGORIES) as Category[]).filter(
    (category) => category !== 'general' || general,
  );
  const [category, setCategory] = useState(categories[0]);
  const [onlyCustomised, setOnlyCustomised] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const invalid = new Set(Object.keys(errors ?? {}).map(categoryOf));

  // New errors (not every render) open the category of the first one and focus it once shown.
  const [seenErrors, setSeenErrors] = useState(errors);
  const [focusing, setFocusing] = useState<{ category: Category }>();
  if (errors !== seenErrors) {
    setSeenErrors(errors);
    const target = invalid.has(category)
      ? category
      : categories.find((c) => invalid.has(c));
    if (target) {
      setCategory(target);
      setFocusing({ category: target });
    }
  }
  useEffect(() => {
    content.current
      ?.querySelector<HTMLElement>(
        `[data-category="${focusing?.category}"] [aria-invalid="true"]`,
      )
      ?.focus();
  }, [focusing]);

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

  const row = (field: ConfigField) => {
    const customised = field.key in values;
    const error = errors?.[field.key]?.[0];
    const applies =
      !field.appliesWhen ||
      field.appliesWhen(effective) ||
      (overriding && customised);
    if (!error && (!applies || (onlyCustomised && !customised))) return null;
    const id = `config-${field.key}`;
    const source = inherited?.[field.key];
    const value = customised ? values[field.key] : source?.value;
    const disabled = readOnly || (overriding && !customised);
    const set = (next: ConfigValue) =>
      onChange({ ...values, [field.key]: next });
    const origin = source
      ? `${ORIGIN[source.origin.type]} ${source.origin.name}`
      : undefined;
    return (
      <ConfigRow
        key={field.key}
        id={id}
        label={field.label}
        description={field.description}
        error={error}
        className={cn(
          overriding && '-ml-3 border-l-2 pl-2.5',
          customised ? 'border-primary' : 'border-transparent',
        )}
        hint={
          overriding && (
            <span
              className={cn(
                'text-xs',
                customised
                  ? 'font-medium text-primary'
                  : 'text-muted-foreground',
              )}
            >
              {customised
                ? `Personalizzato su ${own}`
                : (origin ?? 'Nessun valore')}
            </span>
          )
        }
        action={
          overriding &&
          !readOnly && (
            <div className="w-28 shrink-0">
              {customised ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Ripristina ${field.label}`}
                      onClick={() => reset(field.key)}
                    >
                      Ripristina
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {source
                      ? `Torna a: ${showValue(field.key, source.value)} (${origin})`
                      : 'Torna al valore ereditato'}
                  </TooltipContent>
                </Tooltip>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Personalizza ${field.label}`}
                  onClick={() => set(source?.value ?? field.default)}
                >
                  Personalizza
                </Button>
              )}
            </div>
          )
        }
      >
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
            <SelectTrigger id={id} className="w-full" aria-invalid={!!error}>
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
      </ConfigRow>
    );
  };

  const fieldsets = (section: keyof typeof SECTIONS) => {
    const groups = new Map<string, ReactNode[]>();
    let title = '';
    for (const field of FIELDS.filter((f) => f.section === section)) {
      title = SUBSECTIONS[field.key] ?? title;
      const node = row(field);
      if (node) groups.set(title, [...(groups.get(title) ?? []), node]);
    }
    if (section === 'session' && credentials) {
      groups.set('Credenziali', [
        <Fragment key="credentials">{credentials}</Fragment>,
      ]);
    }
    if (groups.size === 0) {
      return (
        <p className="text-sm text-muted-foreground">
          Nessuna personalizzazione in questa categoria.
        </p>
      );
    }
    return [...groups].map(([legend, rows], index) => (
      <FieldGroup key={legend} className="gap-5">
        {index > 0 && <FieldSeparator />}
        <FieldSet>
          <FieldLegend
            variant="label"
            className="text-xs tracking-wide text-muted-foreground uppercase"
          >
            {legend}
          </FieldLegend>
          <FieldGroup className="gap-5">{rows}</FieldGroup>
        </FieldSet>
      </FieldGroup>
    ));
  };

  return (
    <Tabs
      orientation="vertical"
      value={category}
      onValueChange={(next) => setCategory(next as Category)}
      className="items-start gap-6"
    >
      <div className="sticky top-4 flex w-52 shrink-0 flex-col gap-4">
        <TabsList className="w-full gap-0.5 bg-transparent p-0 group-data-horizontal/tabs:h-auto">
          {categories.map((key) => {
            const customised = Object.keys(values).filter(
              (field) => BY_KEY[field]?.section === key,
            ).length;
            return (
              <TabsTrigger
                key={key}
                value={key}
                data-invalid={invalid.has(key) || undefined}
                className="px-2.5 py-1.5 group-data-vertical/tabs:justify-between data-active:bg-muted group-data-[variant=default]/tabs-list:data-active:shadow-none data-[invalid=true]:text-destructive"
              >
                {CATEGORIES[key]}
                {invalid.has(key) ? (
                  <CircleAlert aria-label="Contiene errori" />
                ) : (
                  overriding &&
                  customised > 0 && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      <span className="sr-only">Personalizzazioni: </span>
                      {customised}
                    </span>
                  )
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>
        {overriding && (
          <Field orientation="horizontal" className="px-2.5">
            <Switch
              id="config-only-customised"
              size="sm"
              checked={onlyCustomised}
              onCheckedChange={setOnlyCustomised}
            />
            <FieldLabel
              htmlFor="config-only-customised"
              className="font-normal"
            >
              Solo personalizzazioni
            </FieldLabel>
          </Field>
        )}
      </div>
      <div
        ref={content}
        className="flex max-w-4xl min-w-0 flex-1 flex-col gap-4"
      >
        {inherited === null && (
          <p role="status" className="rounded-lg border px-4 py-3 text-sm">
            Senza profilo: nessuna configurazione da applicare. Le
            personalizzazioni restano salvate e valgono quando un gruppo
            superiore assegna un profilo.
          </p>
        )}
        {categories.map((key) => (
          <TabsContent
            key={key}
            value={key}
            forceMount
            data-category={key}
            className="flex flex-col gap-5 data-[state=inactive]:hidden"
          >
            {key === 'general' ? general : fieldsets(key)}
          </TabsContent>
        ))}
      </div>
    </Tabs>
  );
}

/** The always reachable Salva/Annulla of an editor page, with its unsaved state or the save's error. */
export function EditorActions({
  dirty,
  error,
  children,
}: {
  dirty: boolean;
  error?: HttpError;
  children: ReactNode;
}) {
  return (
    <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-end gap-2 border-t bg-background px-4 py-3 lg:-mx-6 lg:px-6">
      <div className="mr-auto text-sm">
        {error ? (
          <SaveError error={error} />
        ) : (
          dirty && (
            <span className="text-muted-foreground">Modifiche non salvate</span>
          )
        )}
      </div>
      {children}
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
