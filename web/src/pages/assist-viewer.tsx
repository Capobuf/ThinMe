import {
  type HttpError,
  useCustomMutation,
  useGetIdentity,
  useOne,
} from '@refinedev/core';
import Guacamole from 'guacamole-common-js';
import { ArrowLeft, Maximize, Minimize } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { DeviceSummary } from '../../../server/src/devices/devices.types';
import { useLiveDevices } from '../hooks/use-live-devices';
import type { Identity } from '../providers';

// Guacamole status codes (protocol reference) that guacd reports in English: shown in Italian.
const GUACD_ERRORS: Record<number, string> = {
  0x0202: 'Il dispositivo non risponde.',
  0x0203: 'La connessione al desktop del dispositivo si è interrotta.',
  0x0207: 'Il desktop del dispositivo non è raggiungibile.',
  0x0208: 'Il desktop del dispositivo non è disponibile.',
  0x0209: 'Il desktop del dispositivo è in uso da un’altra connessione.',
  0x0301: 'Il dispositivo ha rifiutato la credenziale della sessione.',
  0x0303: 'Il dispositivo ha rifiutato la connessione.',
};
/** The codes of the ThinMe server's own messages (assist-tunnel.ts), already in Italian. */
const SERVER_MESSAGES = [0x0204, 0x0206];
const DISCONNECTED =
  'Connessione interrotta. La sessione dell’utente può essersi chiusa o lo schermo bloccato.';

type ViewerState = 'connecting' | 'connected' | 'ended';
const STATE_LABEL: Record<ViewerState, string> = {
  connecting: 'Connessione…',
  connected: 'Connesso',
  ended: 'Disconnesso',
};

/**
 * Remote assistance viewer (UI.md §5.6): the operativo's session through guacd, full page with a thin bar.
 * The server's tunnel holds address and credential; leaving the page ends the assistance after a short grace.
 */
export function AssistViewer() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  useLiveDevices();
  const {
    result: device,
    query: { isError, error: loadError },
  } = useOne<DeviceSummary>({ resource: 'devices', id });
  const { data: me } = useGetIdentity<Identity>();
  const session = device?.assist.session;
  const mine = !!session && !!me && session.operator?.id === me.id;
  const active = mine && session.state === 'active';

  const screen = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<ViewerState>('connecting');
  const [error, setError] = useState<string>();
  // Connected once per page, in the session's mode: an ended viewer does not come back by itself.
  const [opened, setOpened] = useState<{ viewOnly: boolean }>();
  const started = !!opened;
  const [fullscreen, setFullscreen] = useState(false);
  const terminate = useCustomMutation();

  if (active && !opened) setOpened({ viewOnly: session.viewOnly });

  useEffect(() => {
    const element = screen.current;
    if (!opened || !element) return;
    const tunnel = new Guacamole.WebSocketTunnel(
      `/api/devices/${id}/assist/tunnel`,
    );
    const client = new Guacamole.Client(tunnel);
    const display = client.getDisplay();
    const view = display.getElement();
    element.appendChild(view);
    const fit = () => {
      const width = display.getWidth();
      const height = display.getHeight();
      if (width && height) {
        display.scale(
          Math.min(element.clientWidth / width, element.clientHeight / height),
        );
      }
    };
    display.onresize = fit;
    const resized = new ResizeObserver(fit);
    resized.observe(element);
    const end = (message: string) => {
      setError((current) => current ?? message);
      setState('ended');
    };
    client.onerror = (status) =>
      end(
        (SERVER_MESSAGES.includes(status.code) && status.message) ||
          (GUACD_ERRORS[status.code] ?? DISCONNECTED),
      );
    tunnel.onerror = () => end(DISCONNECTED);
    client.onstatechange = (clientState) => {
      if (clientState === 3) {
        setState('connected');
        element.focus();
      } else if (clientState === 5) end(DISCONNECTED);
    };
    let keyboard: Guacamole.Keyboard | undefined;
    if (!opened.viewOnly) {
      const mouse = new Guacamole.Mouse(view);
      mouse.onEach(['mousedown', 'mouseup', 'mousemove'], (event) =>
        client.sendMouseState(event.state, true),
      );
      keyboard = new Guacamole.Keyboard(element);
      keyboard.onkeydown = (keysym) => client.sendKeyEvent(1, keysym);
      keyboard.onkeyup = (keysym) => client.sendKeyEvent(0, keysym);
    }
    const ratio = window.devicePixelRatio || 1;
    client.connect(
      new URLSearchParams({
        width: String(Math.round(element.clientWidth * ratio)),
        height: String(Math.round(element.clientHeight * ratio)),
        dpi: String(Math.round(96 * ratio)),
      }).toString(),
    );
    return () => {
      resized.disconnect();
      if (keyboard) {
        keyboard.onkeydown = null;
        keyboard.onkeyup = null;
        keyboard.reset();
      }
      client.onerror = null;
      client.onstatechange = null;
      tunnel.onerror = null;
      client.disconnect();
      view.remove();
    };
  }, [opened, id]);

  useEffect(() => {
    const changed = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);

  const back = `/devices/${id}`;
  const notice = isError
    ? loadError.message
    : error
      ? error
      : !device || !me
        ? null
        : !session
          ? started
            ? 'La sessione di assistenza è terminata.'
            : 'Nessuna sessione di assistenza aperta su questo dispositivo.'
          : !mine
            ? `La sessione di assistenza è di ${session.operator?.name ?? 'un altro operatore'}.`
            : session.state === 'opening'
              ? 'Apertura della sessione sul dispositivo…'
              : session.state === 'closing' && !started
                ? 'La sessione di assistenza è in chiusura.'
                : state === 'connecting'
                  ? 'Connessione al desktop del dispositivo…'
                  : null;
  const failed = isError || !!error || (!!device && !!me && !session);

  return (
    <div className="flex h-svh flex-col bg-background">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b px-3 text-sm">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Torna al dispositivo"
              asChild
            >
              <Link to={back}>
                <ArrowLeft aria-hidden />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Torna al dispositivo</TooltipContent>
        </Tooltip>
        <h1 className="truncate font-semibold">
          {device?.name ?? 'Assistenza remota'}
        </h1>
        <span aria-hidden className="text-muted-foreground">
          ·
        </span>
        <span role="status" className="text-muted-foreground">
          {STATE_LABEL[state]}
        </span>
        {session && (
          <>
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
            <span className="text-muted-foreground">
              {session.viewOnly ? 'Sola visione' : 'Controllo'}
            </span>
          </>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={
                  fullscreen ? 'Esci da schermo intero' : 'Schermo intero'
                }
                disabled={state !== 'connected'}
                onClick={() =>
                  void (document.fullscreenElement
                    ? document.exitFullscreen()
                    : screen.current?.requestFullscreen())
                }
              >
                {fullscreen ? (
                  <Minimize aria-hidden />
                ) : (
                  <Maximize aria-hidden />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {fullscreen ? 'Esci da schermo intero' : 'Schermo intero'}
            </TooltipContent>
          </Tooltip>
          {mine && session.state !== 'closing' && (
            <Button
              variant="destructive"
              disabled={terminate.mutation.isPending}
              onClick={() =>
                terminate.mutate(
                  {
                    url: `/api/devices/${id}/assist/close`,
                    method: 'post',
                    values: {},
                    successNotification: {
                      type: 'success',
                      message: 'Assistenza terminata',
                      description:
                        'La chiusura sul dispositivo compare nelle attività.',
                    },
                    errorNotification: (failure?: HttpError) => ({
                      type: 'error',
                      message: 'Assistenza non terminata',
                      description: failure?.message,
                    }),
                  },
                  { onSuccess: () => void navigate(back) },
                )
              }
            >
              Termina
            </Button>
          )}
        </div>
      </header>
      <div className="relative min-h-0 flex-1 bg-neutral-950">
        <div
          ref={screen}
          tabIndex={0}
          aria-label={`Schermo di ${device?.name ?? 'dispositivo'}`}
          className="flex size-full items-center justify-center overflow-hidden bg-neutral-950 outline-none"
          onMouseDown={() => screen.current?.focus()}
        />
        {notice && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-neutral-950 p-6 text-center text-sm">
            <p className="text-neutral-200" role={failed ? 'alert' : 'status'}>
              {notice}
            </p>
            {failed && (
              <Button variant="outline" asChild>
                <Link to={back}>Torna al dispositivo</Link>
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
