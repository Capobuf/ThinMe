import {
  type HttpError,
  useInvalidate,
  useNotification,
} from '@refinedev/core';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useState } from 'react';
import { ImpactDialog } from '@/components/config-editor';
import type {
  Configuration,
  Preview,
} from '../../../server/src/config/config.types';
import { http } from '../providers';

/** Inherited values, origins and own overrides of a group or device (`groups/<id>`, `devices/<id>`). */
export function useConfiguration(path: string, params?: object) {
  return useQuery<Configuration, HttpError>({
    queryKey: ['configuration', path, params],
    queryFn: async () =>
      (await http.get<Configuration>(`/api/${path}/configuration`, { params }))
        .data,
    placeholderData: keepPreviousData,
  });
}

/**
 * Saves a change to a group, profile or device configuration the way the server wants it (SPEC 12.2):
 * preview first, confirmation when devices are affected, then the save at the previewed revision.
 * If someone else changed the tree meanwhile (409), the preview is made again. `save` can take another
 * path, e.g. the device dropped on a group.
 */
export function useConfigSave(path: string, onSaved?: () => void) {
  const invalidate = useInvalidate();
  const queryClient = useQueryClient();
  const { open } = useNotification();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<HttpError>();
  const [confirming, setConfirming] = useState<{
    at: string;
    values: object;
    preview: Preview;
    again: boolean;
  }>();

  const run = async (task: () => Promise<void>) => {
    setPending(true);
    setError(undefined);
    try {
      await task();
    } catch (failure) {
      setConfirming(undefined);
      setError(failure as HttpError);
    } finally {
      setPending(false);
    }
  };
  const commit = async (at: string, values: object, revision: number) => {
    await http.patch(`/api/${at}`, { ...values, revision });
    setConfirming(undefined);
    for (const resource of ['groups', 'profiles', 'devices']) {
      void invalidate({ resource, invalidates: ['all'] });
    }
    void queryClient.invalidateQueries({ queryKey: ['configuration'] });
    open?.({ type: 'success', message: 'Modifiche salvate' });
    onSaved?.();
  };
  const verify = async (at: string, values: object, again: boolean) => {
    const { data: preview } = await http.post<Preview>(
      `/api/${at}/preview`,
      values,
    );
    if (preview.devices.length > 0)
      setConfirming({ at, values, preview, again });
    else await commit(at, values, preview.revision);
  };

  return {
    pending,
    error,
    save: (values: object, at = path) => run(() => verify(at, values, false)),
    reset: () => setError(undefined),
    dialog: confirming && (
      <ImpactDialog
        devices={confirming.preview.devices}
        again={confirming.again}
        pending={pending}
        onCancel={() => setConfirming(undefined)}
        onConfirm={() =>
          run(async () => {
            const { at, values, preview } = confirming;
            try {
              await commit(at, values, preview.revision);
            } catch (failure) {
              if ((failure as HttpError).statusCode !== 409) throw failure;
              await verify(at, values, true);
            }
          })
        }
      />
    ),
  };
}
