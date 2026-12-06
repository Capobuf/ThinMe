import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Roles } from '../auth/auth.guard.js';
import { setTotal } from '../list-query.js';
import { CreateActivityDto, ListActivitiesQuery } from './activities.dto.js';
import { ActivitiesService } from './activities.service.js';
import { ActivitySummary, BulkActivityRef } from './activities.types.js';

/**
 * Attività (UI.md §5.12): every role reads. Actions on one device live with their resource; a selection of devices
 * creates its activity here.
 */
@Controller('activities')
export class ActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  @Get()
  async list(
    @Query() query: ListActivitiesQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ActivitySummary[]> {
    const { total, rows } = await this.activities.list(query);
    setTotal(response, total);
    return rows;
  }

  /**
   * Azioni massive (#64): Sincronizza, Aggiorna inventario, Riavvia agent, Riavvia, Spegni on the selected devices;
   * Aggiorna agent (#50) for admins only.
   */
  @Roles('admin', 'technician')
  @Post()
  @HttpCode(202)
  create(
    @Req() request: Request,
    @Body() dto: CreateActivityDto,
  ): Promise<BulkActivityRef> {
    const { user } = request.session!;
    if (dto.type === 'agent_update' && user.role !== 'admin') {
      throw new ForbiddenException(
        'Solo un amministratore aggiorna l’agent dei dispositivi.',
      );
    }
    return this.activities.bulk(user.id, dto);
  }
}
