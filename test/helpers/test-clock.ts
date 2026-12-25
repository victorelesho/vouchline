import { ClockService } from '../../src/time/clock.service.js';

/** A clock the tests can move, so time-based rules are tested without waiting. */
export class TestClock extends ClockService {
  private offsetMs = 0;

  override now(): Date {
    return new Date(super.now().getTime() + this.offsetMs);
  }

  advanceSeconds(seconds: number): void {
    this.offsetMs += seconds * 1000;
  }
}
