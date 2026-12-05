import { useInvalidate, useInvalidateAuthStore } from '@refinedev/core';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import { currentUser, forgetSession } from '../providers';

// The server sends a keepalive every 10 s; a proxy or a dropped network can keep a dead stream open.
const SILENT_STREAM_MS = 25_000;

/**
 * Keeps devices, groups, profiles and activities current through the server's event stream (UI.md §4.8);
 * false while the stream is down. A refused stream re-checks the session, so a revoked one returns to the login.
 */
export function useLiveDevices(): boolean {
  const invalidate = useInvalidate();
  const invalidateAuth = useInvalidateAuthStore();
  const [live, setLive] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const queryClient = useQueryClient();
  const refresh = useEffectEvent(
    () => void invalidate({ resource: 'devices', invalidates: ['all'] }),
  );
  // Groups, profiles or overrides changed, possibly from another console.
  const refreshConfig = useEffectEvent(() => {
    for (const resource of ['groups', 'profiles', 'devices']) {
      void invalidate({ resource, invalidates: ['all'] });
    }
    void queryClient.invalidateQueries({ queryKey: ['configuration'] });
  });
  const refreshActivities = useEffectEvent(
    () => void invalidate({ resource: 'activities', invalidates: ['all'] }),
  );
  // Re-checking the auth store remounts the console, so only do it when the session is really gone.
  const recheckSession = useEffectEvent(async () => {
    forgetSession();
    // undefined: server unreachable, keep the console and retry the stream.
    if ((await currentUser().catch(() => undefined)) === null) {
      void invalidateAuth();
    }
  });

  useEffect(() => {
    const events = new EventSource('/api/events');
    let retry: ReturnType<typeof setTimeout> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const reopen = (delayMs: number) => {
      events.close();
      setLive(false);
      retry = setTimeout(() => setAttempt((n) => n + 1), delayMs);
    };
    const alive = () => {
      clearTimeout(silence);
      silence = setTimeout(() => reopen(0), SILENT_STREAM_MS);
    };
    events.onopen = () => {
      setLive(true);
      alive();
      refreshConfig(); // changes missed while disconnected
    };
    events.onerror = () => {
      setLive(false);
      // The browser does not retry a refused stream: check the session, then reopen it.
      if (events.readyState === EventSource.CLOSED) {
        void recheckSession();
        reopen(5_000);
      }
    };
    events.addEventListener('keepalive', alive);
    events.addEventListener('device.changed', () => {
      alive();
      refresh();
    });
    events.addEventListener('config.changed', () => {
      alive();
      refreshConfig();
    });
    events.addEventListener('activity.changed', () => {
      alive();
      refreshActivities();
    });
    return () => {
      events.close();
      clearTimeout(retry);
      clearTimeout(silence);
    };
  }, [attempt]);

  return live;
}
