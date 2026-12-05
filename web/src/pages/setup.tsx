import {
  type HttpError,
  useCustom,
  useGo,
  useRefineOptions,
} from '@refinedev/core';
import { useForm } from '@refinedev/react-hook-form';
import { Navigate } from 'react-router';
import { FormField } from '@/components/form-field';
import { InputPassword } from '@/components/refine-ui/form/input-password';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { FieldGroup, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  EMAIL_RULES,
  PASSWORD_RULES,
  REQUIRED,
  TEXT_RULES,
  URL_RULES,
} from '@/lib/form-rules';

// The body of POST /api/setup (server SetupDto, validated there).
type SetupValues = {
  token: string;
  companyName: string;
  managerUrl: string;
  name: string;
  email: string;
  password: string;
};

/** One-time setup (UI.md §5.1): company, server address and first administrator, guarded by a token from the host. */
export function Setup() {
  const { title } = useRefineOptions();
  const go = useGo();
  const { result: setup } = useCustom<{ required: boolean }>({
    url: '/api/setup',
    method: 'get',
  });
  const {
    register,
    handleSubmit,
    formState: { errors },
    refineCore: { onFinish, formLoading, mutation },
  } = useForm<object, HttpError, SetupValues>({
    defaultValues: { managerUrl: window.location.origin },
    refineCoreProps: {
      resource: 'setup',
      action: 'create',
      redirect: false,
      successNotification: {
        type: 'success',
        message: 'Configurazione completata',
        description: "Accedi con l'account amministratore appena creato.",
      },
      errorNotification: false, // shown inline below
      onMutationSuccess: () => go({ to: '/login', type: 'replace' }),
    },
  });

  if (setup.data?.required === false) return <Navigate to="/login" replace />;
  const failure = mutation.error;
  return (
    <div className="flex min-h-svh items-center justify-center px-6 py-8">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="flex items-center gap-2 [&>svg]:size-5">
            {title.icon}
            <span className="font-semibold">{title.text}</span>
          </div>
          <CardTitle className="text-2xl">Configurazione iniziale</CardTitle>
          <CardDescription>
            Si esegue una sola volta: dopo, gli account li crea un
            amministratore.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            noValidate
            onSubmit={handleSubmit((values) => void onFinish(values))}
          >
            <FieldGroup>
              <FormField
                id="token"
                label="Token di setup"
                description="Generalo sull'host con il comando del README; vale un'ora."
                error={errors.token}
              >
                <Input
                  id="token"
                  autoComplete="off"
                  aria-invalid={!!errors.token}
                  {...register('token', { required: REQUIRED })}
                />
              </FormField>
              <FieldSet>
                <FieldLegend>Azienda</FieldLegend>
                <FieldGroup>
                  <FormField
                    id="companyName"
                    label="Nome azienda"
                    error={errors.companyName}
                  >
                    <Input
                      id="companyName"
                      autoComplete="organization"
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
                      aria-invalid={!!errors.managerUrl}
                      {...register('managerUrl', URL_RULES)}
                    />
                  </FormField>
                </FieldGroup>
              </FieldSet>
              <FieldSet>
                <FieldLegend>Primo amministratore</FieldLegend>
                <FieldGroup>
                  <FormField id="name" label="Nome" error={errors.name}>
                    <Input
                      id="name"
                      autoComplete="name"
                      aria-invalid={!!errors.name}
                      {...register('name', TEXT_RULES)}
                    />
                  </FormField>
                  <FormField id="email" label="Email" error={errors.email}>
                    <Input
                      id="email"
                      type="email"
                      autoComplete="username"
                      aria-invalid={!!errors.email}
                      {...register('email', EMAIL_RULES)}
                    />
                  </FormField>
                  <FormField
                    id="password"
                    label="Password"
                    description="Da 8 a 128 caratteri."
                    error={errors.password}
                  >
                    <InputPassword
                      id="password"
                      autoComplete="new-password"
                      aria-invalid={!!errors.password}
                      {...register('password', PASSWORD_RULES)}
                    />
                  </FormField>
                </FieldGroup>
              </FieldSet>
              {failure && !failure.errors && (
                <p role="alert" className="text-sm text-destructive">
                  {failure.message}
                </p>
              )}
              <Button type="submit" disabled={formLoading}>
                Completa configurazione
              </Button>
              {window.location.protocol === 'http:' && (
                <p className="text-xs text-muted-foreground">
                  Connessione HTTP: traffico e credenziali non sono cifrati.
                </p>
              )}
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
