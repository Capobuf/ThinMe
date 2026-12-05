import {
  Body,
  Controller,
  Get,
  Inject,
  MessageEvent,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { Public, Roles } from '../auth/auth.guard.js';
import { EnrollDto, UpdateDeviceDto } from './devices.dto.js';
import { DevicesService } from './devices.service.js';
import {
  DeviceSummary,
  EnrollmentCommand,
  EnrollmentCredentials,
} from './devices.types.js';
import { EnrollmentService } from './enrollment.service.js';

// Transport keepalive of the console stream, not device presence: the console reopens a silent stream.
const KEEPALIVE_MS = 10_000;

@Controller()
export class DevicesController {
  constructor(
    private readonly devices: DevicesService,
    private readonly enrollment: EnrollmentService,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  @Get('devices')
  list(): Promise<DeviceSummary[]> {
    return this.devices.list();
  }

  @Get('devices/:id')
  get(@Param('id', ParseUUIDPipe) id: string): Promise<DeviceSummary> {
    return this.devices.get(id);
  }

  @Roles('admin')
  @Patch('devices/:id')
  async update(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDeviceDto,
  ): Promise<DeviceSummary> {
    await this.enrollment.setEnrollment(
      request.session!.user.id,
      id,
      dto.enrollment,
    );
    return this.devices.get(id);
  }

  /** Aggiungi dispositivo: the install command with a new enrollment token. */
  @Roles('admin')
  @Post('enrollment-tokens')
  createCommand(@Req() request: Request): Promise<EnrollmentCommand> {
    return this.enrollment.createCommand(request.session!.user.id);
  }

  /** Called by the agent's installer, authorized by the enrollment token in the body. */
  @Public()
  @Post('enrollments')
  enroll(@Body() dto: EnrollDto): Promise<EnrollmentCredentials> {
    return this.enrollment.enroll(dto);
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
