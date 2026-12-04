import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from './auth.guard.js';
import {
  AuthService,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  sessionToken,
} from './auth.service.js';
import type { SessionUser } from './auth.types.js';

const COOKIE_PATH = '/api';

function credentials(body: unknown): { username: string; password: string } {
  const { username, password } = (body ?? {}) as Record<string, unknown>;
  if (
    typeof username !== 'string' ||
    typeof password !== 'string' ||
    !username.trim() ||
    username.length > 64 ||
    !password ||
    password.length > 1024
  ) {
    throw new BadRequestException('Username e password sono obbligatori.');
  }
  return { username, password };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionUser> {
    const { username, password } = credentials(body);
    const { token, user } = await this.auth.login(username, password);
    response.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: request.secure,
      path: COOKIE_PATH,
      maxAge: SESSION_TTL_MS,
    });
    return user;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(sessionToken(request)!);
    response.clearCookie(SESSION_COOKIE, { path: COOKIE_PATH });
  }

  @Get('me')
  me(@Req() request: Request): SessionUser | undefined {
    return request.user;
  }
}
