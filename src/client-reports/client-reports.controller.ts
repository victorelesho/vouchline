import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AppLogger } from '../logging/app-logger.service.js';
import { scrubRoute, scrubText } from '../logging/sanitize.js';
import { IP_LIMIT, MINUTE_MS } from '../rate-limit/rate-limit.constants.js';
import { ClientReportDto } from './dto/client-report.dto.js';

/** A crash is reported at most this many times a minute per IP address; a crash loop cannot flood us. */
export const CLIENT_REPORT_LIMIT_PER_MINUTE = 10;

/**
 * Where every client's error boundary reports a crash (CLAUDE.md sec. 5.10).
 * It needs no session, because the app can crash before sign-in. It answers
 * nothing, stores nothing and only logs (and, in production, reports) a
 * cleaned copy.
 */
@Controller('client-reports')
export class ClientReportsController {
  constructor(private readonly logger: AppLogger) {}

  @Throttle({ [IP_LIMIT]: { limit: CLIENT_REPORT_LIMIT_PER_MINUTE, ttl: MINUTE_MS } })
  @Post()
  @HttpCode(204)
  report(@Body() report: ClientReportDto): void {
    this.logger.logClientCrash({
      message: scrubText(report.message),
      ...(report.stack ? { stack: scrubText(report.stack) } : {}),
      route: scrubRoute(report.route),
      platform: report.platform,
      appVersion: report.appVersion,
    });
  }
}
