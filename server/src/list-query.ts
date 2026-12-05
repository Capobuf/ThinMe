import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import type { Response } from 'express';

/**
 * The list contract of every paginated resource, the one of Refine's simple-rest data provider:
 * rows `_start` to `_end` (exclusive), `_sort` + `_order`, free text `q`, total in `X-Total-Count`.
 * Resources extend it and restrict `_sort` to their own columns.
 */
export class ListQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  _start = 0;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  _end = 50;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  _order: 'asc' | 'desc' = 'asc';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

/** Prisma skip/take for the requested rows; at most 100 per request. */
export function page(query: ListQuery): { skip: number; take: number } {
  return {
    skip: query._start,
    take: Math.min(Math.max(query._end - query._start, 0), 100),
  };
}

export function setTotal(response: Response, total: number): void {
  response.setHeader('X-Total-Count', total);
}
