/**
 * Every state-changing request from the web app carries this header. A browser
 * only sends a custom header on a cross-origin request after a CORS preflight,
 * which the API answers only for the web app's own origin (CSRF defense,
 * backend.md 6.3).
 */
export const CLIENT_HEADER_NAME = 'X-Vouchline-Client';
export const CLIENT_HEADER_VALUE = 'web';

export const CSRF_REJECTED_CODE = 'CSRF_REJECTED';

/** Headers the browser may send on a cross-origin request. */
export const ALLOWED_REQUEST_HEADERS = ['Content-Type', CLIENT_HEADER_NAME];
