import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
} from '@nestjs/common';
import { APIError } from 'better-auth/api';
import type { Response } from 'express';
import { AUTH_ERROR_MESSAGES } from './messages.js';

/** Errors of server-side auth.api calls, in the same shape as Nest's: { statusCode, message, code }. */
@Catch(APIError)
export class AuthErrorFilter implements ExceptionFilter {
  catch(error: APIError, host: ArgumentsHost): void {
    const code = error.body?.code;
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(error.statusCode)
      .json({
        statusCode: error.statusCode,
        message:
          (code && AUTH_ERROR_MESSAGES[code]) ??
          error.body?.message ??
          error.message,
        code,
      });
  }
}
