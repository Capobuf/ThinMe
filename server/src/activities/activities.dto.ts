import { IsOptional, IsUUID } from 'class-validator';
import { ListQuery } from '../list-query.js';

/** Newest first; `deviceId` keeps the activities that include that device. */
export class ListActivitiesQuery extends ListQuery {
  @IsOptional()
  @IsUUID()
  deviceId?: string;
}
