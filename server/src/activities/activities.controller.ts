import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { setTotal } from '../list-query.js';
import { ListActivitiesQuery } from './activities.dto.js';
import { ActivitiesService } from './activities.service.js';
import { ActivitySummary } from './activities.types.js';

/** Attività (UI.md §5.12): every role reads. Actions that create activities live with their resource. */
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
}
