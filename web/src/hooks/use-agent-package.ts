import { useCustom } from '@refinedev/core';
import type { AgentPackage } from '../../../server/src/activities/activities.types';

/** The agent version Aggiorna agent installs (#50); undefined while unknown or when the server serves none. */
export function useAgentPackage(): string | undefined {
  const { result } = useCustom<AgentPackage>({
    url: '/api/agent-package',
    method: 'get',
    errorNotification: false,
    queryOptions: { retry: false },
  });
  return result.data?.version;
}
