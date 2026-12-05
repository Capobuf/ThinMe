import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';
import type { PolicyMode } from './resolver.js';

const POLICY_MODES = ['INHERIT', 'ASSIGN', 'NONE'];

export class CreateGroupDto {
  @IsString()
  @Length(1, 100)
  name: string;

  @IsUUID()
  parentId: string;
}

export class GroupPolicyDto {
  @IsOptional()
  @IsIn(POLICY_MODES)
  policyMode?: PolicyMode;

  /** Required with ASSIGN, ignored otherwise. */
  @IsOptional()
  @IsUUID()
  profileId?: string;
}

export class UpdateGroupDto extends GroupPolicyDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;

  /** Moves the group, with its subgroups and devices. */
  @IsOptional()
  @IsUUID()
  parentId?: string;

  /** Replaces the group's customised fields; checked against the configuration schema. */
  @IsOptional()
  @IsObject()
  overrides?: Record<string, unknown>;

  /** From the preview; required to save anything but a new name. */
  @IsOptional()
  @IsInt()
  revision?: number;
}

export class CreateProfileDto {
  @IsString()
  @Length(1, 100)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;

  /** A value for every field of the configuration schema. */
  @IsObject()
  config: Record<string, unknown>;
}

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  /** From the preview; required to save a new config. */
  @IsOptional()
  @IsInt()
  revision?: number;
}
