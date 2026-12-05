import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request, Response } from 'express';
import { Roles } from '../auth/auth.guard.js';
import { setTotal } from '../list-query.js';
import {
  CreateUserDto,
  ListUsersQuery,
  ResetPasswordDto,
  UpdateUserDto,
} from './users.dto.js';
import { UserSummary } from './users.types.js';
import { UsersService } from './users.service.js';

const caller = (request: Request) => ({
  actorId: request.session!.user.id,
  headers: fromNodeHeaders(request.headers),
});

@Roles('admin')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  async list(
    @Query() query: ListUsersQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<UserSummary[]> {
    const { total, users } = await this.users.list(query);
    setTotal(response, total);
    return users;
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string): Promise<UserSummary> {
    return this.users.get(id);
  }

  @Post()
  create(
    @Req() request: Request,
    @Body() dto: CreateUserDto,
  ): Promise<UserSummary> {
    const { actorId, headers } = caller(request);
    return this.users.create(actorId, headers, dto);
  }

  @Patch(':id')
  update(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
  ): Promise<UserSummary> {
    const { actorId, headers } = caller(request);
    return this.users.update(actorId, headers, id, dto);
  }

  /** Sets a new password chosen by the admin and ends the user's sessions. */
  @Post(':id/password')
  @HttpCode(204)
  resetPassword(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetPasswordDto,
  ): Promise<void> {
    const { actorId, headers } = caller(request);
    return this.users.resetPassword(actorId, headers, id, dto.password);
  }
}
