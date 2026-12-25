import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppLogger } from './app-logger.service.js';
import { INTERNAL_ERROR_CODE } from './logging.constants.js';

const GENERIC_MESSAGE = 'Something went wrong. Please try again.';

/**
 * The one place every unhandled error ends up. Errors we raised on purpose keep
 * the answer they already have (so the API contract does not change). Anything
 * unexpected is answered with a generic 500 that reveals nothing, and is logged
 * and reported with the request id. Client mistakes (4xx) are not reported.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: AppLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();

    let status: number;
    let body: unknown;
    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const answer = exception.getResponse();
      body = typeof answer === 'string' ? { statusCode: status, message: answer } : answer;
    } else {
      status = HttpStatus.INTERNAL_SERVER_ERROR;
      body = { statusCode: status, code: INTERNAL_ERROR_CODE, message: GENERIC_MESSAGE };
    }

    // The route pattern (never the URL, which can carry ids or query values).
    const route = `${request.method} ${request.route?.path ?? 'unmatched route'}`;
    if (status >= 500) this.logger.logException(exception, route);
    else this.logger.logException(`${status} ${exception instanceof Error ? exception.constructor.name : 'error'}`, route, 'debug');

    if (!response.headersSent) response.status(status).json(body);
  }
}
