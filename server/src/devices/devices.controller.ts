import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  MessageEvent,
  NotFoundException,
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
import { ActivitiesService } from '../activities/activities.service.js';
import { ActivityRef, AgentPackage } from '../activities/activities.types.js';
import { AUTH, type Auth } from '../auth/auth.js';
import { Public, Roles } from '../auth/auth.guard.js';
import { ConfigService } from '../config/config.service.js';
import { ConsoleEvents } from '../events.js';
import {
  AdoptDeviceDto,
  EnrollDto,
  RenameDeviceDto,
  UpdateDeviceDto,
} from './devices.dto.js';
import { DevicesService } from './devices.service.js';
import {
  DeviceLogsSummary,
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
    private readonly config: ConfigService,
    private readonly activities: ActivitiesService,
    private readonly consoleEvents: ConsoleEvents,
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
    await this.enrollment.setEnrollment(request.session!.user.id, id, dto);
    return this.devices.get(id);
  }

  /** Rinomina: the name shown in ThinMe only. */
  @Roles('admin')
  @Patch('devices/:id/name')
  async rename(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { name }: RenameDeviceDto,
  ): Promise<DeviceSummary> {
    await this.devices.rename(request.session!.user.id, id, name);
    return this.devices.get(id);
  }

  /**
   * Adotta: names and places the device, then sends the one-time destructive conversion. Accepted means
   * sent: the outcome arrives with the activity.
   */
  @Roles('admin')
  @Post('devices/:id/adopt')
  @HttpCode(202)
  adopt(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdoptDeviceDto,
  ): Promise<ActivityRef> {
    return this.config.adopt(request.session!.user.id, id, dto);
  }

  /** Sincronizza: applies the desired configuration again on an adopted, online device. */
  @Roles('admin', 'technician')
  @Post('devices/:id/sync')
  @HttpCode(202)
  sync(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ActivityRef> {
    return this.activities.sync(request.session!.user.id, id);
  }

  /** Riavvia: one adopted, online device; the outcome arrives with the activity, from the next boot. */
  @Roles('admin', 'technician')
  @Post('devices/:id/reboot')
  @HttpCode(202)
  reboot(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ActivityRef> {
    return this.activities.power(request.session!.user.id, id, 'reboot');
  }

  /** Spegni: one adopted, online device; succeeded once its agent saw systemd accept the poweroff. */
  @Roles('admin', 'technician')
  @Post('devices/:id/shutdown')
  @HttpCode(202)
  shutdown(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ActivityRef> {
    return this.activities.power(request.session!.user.id, id, 'shutdown');
  }

  /** Riavvia agent: one adopted, online device; succeeded from the restarted agent's new MQTT session. */
  @Roles('admin', 'technician')
  @Post('devices/:id/agent-restart')
  @HttpCode(202)
  agentRestart(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ActivityRef> {
    return this.activities.power(request.session!.user.id, id, 'agent_restart');
  }

  /**
   * Aggiorna agent (#50): admins only, one adopted, online device with an older agent that can update itself;
   * succeeded from the new agent process, which must announce the package's version.
   */
  @Roles('admin')
  @Post('devices/:id/agent-update')
  @HttpCode(202)
  agentUpdate(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ActivityRef> {
    return this.activities.bulk(request.session!.user.id, {
      type: 'agent_update',
      deviceIds: [id],
    });
  }

  /** The agent version Aggiorna agent installs: the package the manager serves now. */
  @Get('agent-package')
  async agentPackage(): Promise<AgentPackage> {
    const pkg = await this.activities.agentPackage();
    if (!pkg) {
      throw new NotFoundException(
        'Pacchetto dell’agent non disponibile sul server.',
      );
    }
    return pkg;
  }

  /** Aggiorna inventario: one adopted, online device; succeeded once the agent sent a new snapshot. */
  @Roles('admin', 'technician')
  @Post('devices/:id/inventory-refresh')
  @HttpCode(202)
  inventoryRefresh(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ActivityRef> {
    return this.activities.power(
      request.session!.user.id,
      id,
      'inventory_refresh',
    );
  }

  /** Aggiorna log: one adopted, online device; succeeded once the agent sent the snapshot for this request. */
  @Roles('admin', 'technician')
  @Post('devices/:id/logs-read')
  @HttpCode(202)
  logsRead(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ActivityRef> {
    return this.activities.power(request.session!.user.id, id, 'logs_read');
  }

  /**
   * Segui: the same snapshot, then the device sends its new events for 5 minutes; the console renews it while its
   * Log tab is open.
   */
  @Roles('admin', 'technician')
  @Post('devices/:id/logs-follow')
  @HttpCode(202)
  logsFollow(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ActivityRef> {
    return this.activities.power(request.session!.user.id, id, 'logs_follow');
  }

  /** Log: diagnostic content, for admins and technicians only (viewers never read it). */
  @Roles('admin', 'technician')
  @Get('devices/:id/logs')
  logs(@Param('id', ParseUUIDPipe) id: string): Promise<DeviceLogsSummary> {
    return this.devices.logs(id);
  }

  /**
   * Assistenza: shares the operativo's session with GNOME Remote Desktop, if the device's configuration allows
   * it; the outcome arrives with the activity.
   */
  @Roles('admin', 'technician')
  @Post('devices/:id/assist')
  @HttpCode(202)
  openAssist(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ActivityRef> {
    return this.activities.openAssist(request.session!.user.id, id);
  }

  /**
   * Termina: the session's access ends at once; the device stops sharing and removes the credential now or as
   * soon as it can take the command (the outcome arrives with the activity).
   */
  @Roles('admin', 'technician')
  @Post('devices/:id/assist/close')
  @HttpCode(204)
  closeAssist(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.activities.closeAssist(request.session!.user.id, id);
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
      this.consoleEvents,
      keepalive.pipe(
        startWith(0),
        map((): MessageEvent => ({ type: 'keepalive', data: {} })),
      ),
    ).pipe(takeUntil(sessionEnded));
  }
}
