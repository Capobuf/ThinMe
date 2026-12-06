import type { IncomingMessage } from 'node:http';
import { connect, isIPv4, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import { ActivitiesService } from '../activities/activities.service.js';
import { AUTH, type Auth } from '../auth/auth.js';
import { requiredEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

const TUNNEL_PATH = /^\/api\/devices\/([0-9a-f-]{36})\/assist\/tunnel$/;
const ASSIST_ROLES = ['admin', 'technician'];
/** How often an open tunnel checks its console session, its handshake and the browser's pings. */
const CHECK_MS = 5_000;
/** The browser's client pings every 0.5 s: silence means it is gone. */
const SILENT_MS = 15_000;
const HANDSHAKE_MS = 20_000;
/** A viewer that drops (reload, short network loss) may come back before its assistance ends. */
const VIEWER_GRACE_MS = 10_000;
// Guacamole status codes (protocol reference) for the tunnel's own Italian messages, distinct from those guacd
// reports for RDP (e.g. 0x20B, 0x303), which the viewer translates: the assistance ended; nothing to connect to.
const RESOURCE_CLOSED = String(0x206);
const RESOURCE_NOT_FOUND = String(0x204);
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** One Guacamole instruction: each element as `length.value`, the length in Unicode code points. */
export function encodeInstruction(...elements: string[]): string {
  return `${elements.map((e) => `${Array.from(e).length}.${e}`).join(',')};`;
}

/** The first complete instruction in `data` and its length in `data`; null until more data arrives. */
export function parseInstruction(
  data: string,
): { elements: string[]; length: number } | null {
  const elements: string[] = [];
  let start = 0;
  for (;;) {
    const dot = data.indexOf('.', start);
    const digits = data.slice(start, dot < 0 ? undefined : dot);
    if (!/^\d{0,8}$/.test(digits) || (dot >= 0 && digits === '')) {
      throw new Error('invalid Guacamole instruction');
    }
    if (dot < 0) return null;
    let end = dot + 1;
    for (let n = Number(digits); n > 0; n--) {
      if (end >= data.length) return null;
      end += data.codePointAt(end)! > 0xffff ? 2 : 1;
    }
    if (end >= data.length) return null;
    elements.push(data.slice(dot + 1, end));
    if (data[end] === ';') return { elements, length: end + 1 };
    if (data[end] !== ',') throw new Error('invalid Guacamole instruction');
    start = end + 1;
  }
}

/**
 * The remote assistance viewer's WebSocket tunnel (SPEC 07.5): guacamole-common-js in the console talks to guacd
 * through it. Only the operator who opened an active session, signed in with a role allowed to assist, gets a
 * tunnel; the server makes guacd's handshake itself, so the device's address and the session's credential never
 * reach the browser. One tunnel per session (a new one replaces it). Its end ends the assistance: at once from
 * the device's side, after a short grace from the browser's side; a console session that ends closes it.
 */
@Injectable()
export class AssistTunnel implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AssistTunnel.name);
  // Browser instructions are mouse, keys, sizes and acknowledgements: small.
  private readonly server = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
  });
  private readonly guacdHost = requiredEnv('GUACD_HOST');
  private readonly guacdPort = Number(requiredEnv('GUACD_PORT'));
  private stopping = false;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly prisma: PrismaService,
    private readonly activities: ActivitiesService,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  onApplicationBootstrap(): void {
    this.adapterHost.httpAdapter
      .getHttpServer()
      .on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) =>
        this.upgrade(request, socket, head).catch((error: unknown) => {
          this.logger.error(`Viewer tunnel: ${String(error)}`);
          socket.destroy();
        }),
      );
  }

  onModuleDestroy(): void {
    this.stopping = true;
    for (const client of this.server.clients) client.terminate();
  }

  private async upgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): Promise<void> {
    const reject = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    };
    const url = new URL(request.url ?? '/', 'http://localhost');
    const [, deviceId] = TUNNEL_PATH.exec(url.pathname) ?? [];
    if (!deviceId) return reject('404 Not Found');
    // A WebSocket is not subject to the same-origin policy: only the console's own pages may open one.
    const { origin, host } = request.headers;
    if (!origin || URL.parse(origin)?.host !== host) {
      return reject('403 Forbidden');
    }
    const headers = fromNodeHeaders(request.headers);
    const session = await this.auth.api.getSession({ headers });
    if (!session) return reject('401 Unauthorized');
    if (!ASSIST_ROLES.includes(session.user.role ?? '')) {
      return reject('403 Forbidden');
    }
    const size = ['width', 'height', 'dpi'].map((key) =>
      Number(url.searchParams.get(key)),
    );
    const [width = 0, height = 0, dpi = 0] = size;
    if (
      !size.every(Number.isInteger) ||
      width < 1 ||
      width > 8192 ||
      height < 1 ||
      height > 8192 ||
      dpi < 48 ||
      dpi > 480
    ) {
      return reject('400 Bad Request');
    }
    this.server.handleUpgrade(request, socket, head, (ws) =>
      this.open(ws, deviceId, session.user.id, headers, size.map(String)).catch(
        (error: unknown) => {
          this.logger.error(`Viewer tunnel: ${String(error)}`);
          ws.terminate();
        },
      ),
    );
  }

  private async open(
    ws: WebSocket,
    deviceId: string,
    userId: string,
    headers: Headers,
    size: string[],
  ): Promise<void> {
    const deny = (message: string) => {
      ws.send(encodeInstruction('error', message, RESOURCE_NOT_FOUND));
      ws.close();
    };
    const session = await this.prisma.remoteSession.findFirst({
      where: { deviceId, endedAt: null, endReason: null },
      include: { target: true, device: true },
    });
    if (!session || session.password === null) {
      return deny(
        'Nessuna sessione di assistenza aperta su questo dispositivo.',
      );
    }
    if (session.operatorId !== userId) {
      return deny('La sessione di assistenza è di un altro operatore.');
    }
    if (session.target.state !== 'succeeded') {
      return deny('La sessione di assistenza non è ancora aperta.');
    }
    const address = session.device.addresses.find((a) => isIPv4(a));
    if (!address) {
      return deny('Il dispositivo non ha comunicato un indirizzo IPv4.');
    }
    const { id, password, viewOnly } = session;
    const { viewers } = this.activities;
    viewers.get(id)?.('Il viewer è stato aperto in un’altra finestra.');

    let guacd: Socket | undefined;
    let check: ReturnType<typeof setInterval> | undefined;
    let finished = false;
    /** browser: it left, maybe to come back; device: the connection to the device ended; server: closed here. */
    const finish = (why: 'browser' | 'device' | 'server', message?: string) => {
      if (finished) return;
      finished = true;
      clearInterval(check);
      guacd?.destroy();
      if (message && ws.readyState === WebSocket.OPEN) {
        ws.send(encodeInstruction('error', message, RESOURCE_CLOSED));
      }
      ws.close();
      if (viewers.get(id) === close) viewers.delete(id);
      this.logger.log(`Assistance viewer ${id} closed (${why})`);
      if (this.stopping) return;
      if (why === 'device') {
        void this.activities.endAssist(id, 'remote_closed');
      } else if (why === 'browser') {
        this.activities.expectViewer(id, VIEWER_GRACE_MS, 'disconnected');
      }
    };
    const close = (message: string) => finish('server', message);
    viewers.set(id, close);
    // Ended while this tunnel was being set up: its end did not see this viewer.
    if (
      (await this.prisma.remoteSession.count({
        where: { id, endReason: null },
      })) === 0
    ) {
      return finish('server', 'La sessione di assistenza è terminata.');
    }
    // Closed by the browser while this tunnel was being set up: its close event has already gone.
    if (ws.readyState !== WebSocket.OPEN) return finish('browser');
    this.logger.log(`Assistance viewer ${id} opened`);
    const tunnel = connect(this.guacdPort, this.guacdHost);
    guacd = tunnel;
    const decoder = new StringDecoder('utf8');
    const started = Date.now();
    let lastSeen = started;
    let ready = false;
    let pending = '';

    // guacd's protocol handshake (Guacamole protocol reference); only the parameters ThinMe chooses.
    const params: Record<string, string> = {
      hostname: address,
      port: '3389',
      username: 'thinme',
      password: password!,
      security: 'nla',
      // GNOME Remote Desktop's certificate is self-signed, generated on the device for the assistance.
      'ignore-cert': 'true',
      'disable-copy': 'true',
      'disable-paste': 'true',
      'disable-audio': 'true',
      'read-only': viewOnly ? 'true' : '',
    };
    const handshake = ([opcode, ...args]: string[]) => {
      if (opcode === 'args') {
        tunnel.write(
          encodeInstruction('size', ...size) +
            encodeInstruction('audio') +
            encodeInstruction('video') +
            encodeInstruction('image', ...IMAGE_TYPES) +
            encodeInstruction(
              'connect',
              ...args.map((name) =>
                name.startsWith('VERSION_') ? name : (params[name] ?? ''),
              ),
            ),
        );
      } else if (opcode === 'ready') {
        ready = true;
        ws.send(encodeInstruction('', args[0] ?? id));
      } else if (opcode === 'error') {
        ws.send(encodeInstruction(opcode, ...args));
      }
    };
    tunnel.on('connect', () =>
      tunnel.write(encodeInstruction('select', 'rdp')),
    );
    tunnel.on('data', (chunk) => {
      pending += decoder.write(chunk);
      try {
        for (
          let next = !ready && parseInstruction(pending);
          next;
          next = !ready && parseInstruction(pending)
        ) {
          pending = pending.slice(next.length);
          handshake(next.elements);
        }
      } catch (error) {
        this.logger.error(`guacd: ${String(error)}`);
        return finish('device');
      }
      if (ready && pending) {
        ws.send(pending);
        pending = '';
      }
    });
    tunnel.on('error', (error) => {
      this.logger.error(`guacd: ${error.message}`);
      finish('device', 'Il servizio del viewer non è raggiungibile.');
    });
    tunnel.on('close', () => finish('device'));

    ws.on('message', (data: RawData, binary) => {
      lastSeen = Date.now();
      if (binary) return finish('browser');
      let text = (data as Buffer).toString('utf8');
      try {
        while (text) {
          const next = parseInstruction(text);
          if (!next) throw new Error('incomplete Guacamole instruction');
          const raw = text.slice(0, next.length);
          text = text.slice(next.length);
          const [opcode] = next.elements;
          if (opcode === '')
            ws.send(raw); // the client's connection test ping, answered by the tunnel
          else if (opcode === 'disconnect') return finish('browser');
          else if (ready) tunnel.write(raw);
        }
      } catch (error) {
        this.logger.warn(`Viewer ${id}: ${String(error)}`);
        finish('browser');
      }
    });
    ws.on('close', () => finish('browser'));
    ws.on('error', () => finish('browser'));

    check = setInterval(() => {
      if (Date.now() - lastSeen > SILENT_MS) return finish('browser');
      if (!ready && Date.now() - started > HANDSHAKE_MS) {
        return finish('device', 'Il dispositivo non ha risposto in tempo.');
      }
      // Logout, expiry, revocation, a role change or a deactivation end the console session.
      this.auth.api
        .getSession({ headers })
        .then(async (current) => {
          if (!current || !ASSIST_ROLES.includes(current.user.role ?? '')) {
            await this.activities.endAssist(id, 'signed_out');
          }
        })
        .catch((error: unknown) =>
          this.logger.error(`Viewer ${id}: ${String(error)}`),
        );
    }, CHECK_MS);
  }
}
