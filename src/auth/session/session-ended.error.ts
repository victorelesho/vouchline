import { SessionEndReason } from './session-end-reason.enum.js';

/**
 * Raised by the session store when the cookie's session was ended by the
 * server. The session wrapper turns it into a 401 with a machine-readable code.
 */
export class SessionEndedError extends Error {
  constructor(readonly reason: SessionEndReason) {
    super(`Session ended: ${reason}`);
    this.name = 'SessionEndedError';
  }
}
