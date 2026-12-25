import type { NextFunction, Request, Response } from 'express';
import {
  CLIENT_HEADER_NAME,
  CLIENT_HEADER_VALUE,
  CSRF_REJECTED_CODE,
} from './security.constants.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF protection for cookie sessions, with no token to store.
 *
 * A request that can change something must come from the web app: its `Origin`
 * must equal the web origin exactly, and it must carry our custom header.
 * `Origin` is compared exactly because `Sec-Fetch-Site: same-site` is also true
 * for a malicious sibling subdomain, so it is not used. A request with no
 * `Origin` (or `Origin: null`) is refused. Safe methods never change anything,
 * so they pass.
 */
export function createCsrfProtection(webOrigin: string) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(request.method)) return next();

    const fromWebApp =
      request.get('Origin') === webOrigin &&
      request.get(CLIENT_HEADER_NAME) === CLIENT_HEADER_VALUE;
    if (fromWebApp) return next();

    response.status(403).json({
      statusCode: 403,
      code: CSRF_REJECTED_CODE,
      message: 'This request was not allowed.',
    });
  };
}
