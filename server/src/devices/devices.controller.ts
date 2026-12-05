import {
  Controller,
  Get,
  Inject,
  MessageEvent,
  Req,
  Sse,
} from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import {
  concatMap,
  filter,
  interval,
  map,
  merge,
  type Observable,
  startWith,
  takeUntil,
} from 'rxjs';
import { AUTH, type Auth } from '../auth/auth.js';
import { DevicesService } from './devices.service.js';
import type { DeviceSummary } from './devices.types.js';

// Transport keepalive of the console stream, not device presence: the console reopens a silent stream.
const KEEPALIVE_MS = 10_000;

@Controller()
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  @Get('devices')
  list(): Promise<DeviceSummary[]> {
    return this.devices.list();
  }

  /**
   * The console's single live stream: events carry ids only, REST stays authoritative.
   * The session is checked again at every keepalive, so logout, expiry and revocation close the stream.
   */
  @Sse('events')
  events(@Req() request: Request): Observable<MessageEvent> {
    const headers = fromNodeHeaders(request.headers);
    const keepalive = interval(KEEPALIVE_MS);
    const sessionEnded = keepalive.pipe(
      concatMap(() => this.auth.api.getSession({ headers })),
      filter((session) => !session),
    );
    return merge(
      this.devices.events,
      keepalive.pipe(
        startWith(0),
        map((): MessageEvent => ({ type: 'keepalive', data: {} })),
      ),
    ).pipe(takeUntil(sessionEnded));
  }
}
