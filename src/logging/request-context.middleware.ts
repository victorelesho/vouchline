import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { REQUEST_ID_HEADER } from './logging.constants.js';
import { runWithLogContext } from './request-context.js';

/**
 * Gives every request an id of our own making. A caller-supplied id is never
 * trusted, so nobody can forge log lines or make two requests look like one.
 * It runs first, so even requests that are refused later have an id.
 */
export function requestContextMiddleware(_request: Request, response: Response, next: NextFunction): void {
  const requestId = randomUUID();
  response.setHeader(REQUEST_ID_HEADER, requestId);
  runWithLogContext({ requestId }, next);
}
