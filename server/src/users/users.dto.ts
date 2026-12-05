import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { ROLES, type Role } from '../auth/roles.js';
import { ListQuery } from '../list-query.js';

export class ListUsersQuery extends ListQuery {
  @IsOptional()
  @IsIn(['name', 'email', 'role', 'createdAt'])
  _sort: 'name' | 'email' | 'role' | 'createdAt' = 'name';
}

export class CreateUserDto {
  @IsString()
  @Length(1, 100)
  name: string;

  @IsEmail()
  @MaxLength(254)
  email: string;

  /** Length limits are Better Auth's (8–128). */
  @IsString()
  @Length(8, 128)
  password: string;

  @IsIn(ROLES)
  role: Role;
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;

  @IsOptional()
  @IsIn(ROLES)
  role?: Role;

  /** false deactivates the account and ends its sessions. */
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ResetPasswordDto {
  @IsString()
  @Length(8, 128)
  password: string;
}
