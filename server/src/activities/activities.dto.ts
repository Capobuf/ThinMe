import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsIn,
  IsOptional,
  IsUUID,
} from 'class-validator';
import { ListQuery } from '../list-query.js';
import type { BulkType } from './activities.types.js';

/** Newest first; `deviceId` keeps the activities that include that device. */
export class ListActivitiesQuery extends ListQuery {
  @IsOptional()
  @IsUUID()
  deviceId?: string;
}

const BULK_TYPES: BulkType[] = [
  'config_apply',
  'inventory_refresh',
  'agent_restart',
  'reboot',
  'shutdown',
  'agent_update',
];

/** Azioni massive (#64): the devices the console listed when the action was confirmed. */
export class CreateActivityDto {
  @IsIn(BULK_TYPES)
  type: BulkType;

  @ArrayNotEmpty()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  deviceIds: string[];
}
