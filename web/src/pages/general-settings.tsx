import { type HttpError, useCan } from '@refinedev/core';
import { useForm } from '@refinedev/react-hook-form';
import { FormField } from '@/components/form-field';
import {
  ListView,
  ListViewHeader,
} from '@/components/refine-ui/views/list-view';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { TEXT_RULES, URL_RULES } from '@/lib/form-rules';
import type { GeneralSettings as Settings } from '../../../server/src/settings/settings.types';

type Values = Pick<Settings, 'companyName' | 'managerUrl'>;

/** Impostazioni › Generali (UI.md §5.14): admins edit, other roles read. */
export function GeneralSettings() {
  const { data: access } = useCan({ resource: 'settings', action: 'edit' });
  const readOnly = !access?.can;
  const {
    register,
    handleSubmit,
    formState: { errors },
    refineCore: { onFinish, formLoading, query },
  } = useForm<Settings, HttpError, Values>({
    refineCoreProps: {
      resource: 'settings',
      id: 'general',
      action: 'edit',
      redirect: false,
    },
  });

  return (
    <ListView>
      <ListViewHeader title="Impostazioni generali" />
      {query?.isError ? (
        <div role="alert" className="rounded-lg border px-4 py-3 text-sm">
          <p className="text-destructive">
            Impossibile caricare le impostazioni.
          </p>
          <p className="text-muted-foreground">{query.error.message}</p>
          <Button
            variant="outline"
            className="mt-3"
            onClick={() => void query.refetch()}
          >
            Riprova
          </Button>
        </div>
      ) : query?.isLoading ? (
        <Skeleton className="h-40 max-w-xl" />
      ) : (
        <form
          noValidate
          className="max-w-xl"
          onSubmit={handleSubmit((values) => void onFinish(values))}
        >
          <FieldGroup>
            <FormField
              id="companyName"
              label="Nome azienda"
              error={errors.companyName}
            >
              <Input
                id="companyName"
                readOnly={readOnly}
                aria-invalid={!!errors.companyName}
                {...register('companyName', TEXT_RULES)}
              />
            </FormField>
            <FormField
              id="managerUrl"
              label="Indirizzo del server"
              description="Con cui agent e browser raggiungono il server; http://IP:porta è ammesso."
              error={errors.managerUrl}
            >
              <Input
                id="managerUrl"
                type="url"
                readOnly={readOnly}
                aria-invalid={!!errors.managerUrl}
                {...register('managerUrl', URL_RULES)}
              />
            </FormField>
            {readOnly ? (
              <p className="text-sm text-muted-foreground">
                Solo un amministratore può modificare queste impostazioni.
              </p>
            ) : (
              <div>
                <Button type="submit" disabled={formLoading}>
                  Salva
                </Button>
              </div>
            )}
          </FieldGroup>
        </form>
      )}
    </ListView>
  );
}
