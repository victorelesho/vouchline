import { Injectable } from '@nestjs/common';

/**
 * The only source of "now" for application code (backend.md 6.10).
 * Tests replace it to control time.
 */
@Injectable()
export class ClockService {
  now(): Date {
    return new Date();
  }
}
