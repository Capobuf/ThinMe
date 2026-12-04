import { Controller, Get, MessageEvent, Sse } from '@nestjs/common';
import { interval, map, merge, type Observable, startWith } from 'rxjs';
import { DevicesService } from './devices.service.js';
import type { DeviceSummary } from './devices.types.js';

// Transport keepalive of the console stream, not device presence: the console reopens a silent stream.
const KEEPALIVE_MS = 10_000;

@Controller()
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Get('devices')
  list(): Promise<DeviceSummary[]> {
    return this.devices.list();
  }

  /** The console's single live stream: events carry ids only, REST stays authoritative. */
  @Sse('events')
  events(): Observable<MessageEvent> {
    const keepalive = interval(KEEPALIVE_MS).pipe(
      startWith(0),
      map((): MessageEvent => ({ type: 'keepalive', data: {} })),
    );
    return merge(this.devices.events, keepalive);
  }
}
