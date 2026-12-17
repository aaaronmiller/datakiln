import type { Issue } from '@datakiln/schema';

/** A failure with an HTTP status and a code the clients can act on. */
export class ApiFailure extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 422 | 500,
    readonly code: string,
    message: string,
    readonly extra: { hint?: string; issues?: Issue[] } = {},
  ) {
    super(message);
    this.name = 'ApiFailure';
  }
}

export const notFound = (what: string): ApiFailure => new ApiFailure(404, 'NOT_FOUND', `There is no ${what}.`);
export const badRequest = (message: string, hint?: string): ApiFailure => new ApiFailure(400, 'BAD_REQUEST', message, hint ? { hint } : {});
