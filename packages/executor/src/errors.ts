import type { ErrorCode, StepError } from '@datakiln/schema';

/** A failure with a code the interface can explain. */
export class KilnError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;
  readonly details: Partial<StepError>;

  constructor(code: ErrorCode, message: string, details: Partial<StepError> & { hint?: string } = {}) {
    super(message);
    this.name = 'KilnError';
    this.code = code;
    this.hint = details.hint;
    this.details = details;
  }
}

export function isAbort(err: unknown): boolean {
  return err instanceof KilnError ? err.code === 'CANCELLED' : err instanceof Error && (err.name === 'AbortError' || /Target (page, context or browser|closed)|has been closed|browser has disconnected/i.test(err.message));
}

/** Turn anything thrown into the error shape stored in events and run records. */
export function toStepError(err: unknown): StepError {
  if (err instanceof KilnError) {
    const out: StepError = { ...err.details, code: err.code, message: err.message };
    if (err.hint) out.hint = err.hint;
    return out;
  }
  if (err instanceof Error) {
    const firstLine = err.message.split('\n')[0] ?? err.message;
    if (err.name === 'TimeoutError' || /Timeout \d+ms exceeded/.test(err.message)) return { code: 'TIMEOUT', message: firstLine };
    if (err.name === 'DkelError') return { code: 'PARAM_INVALID', message: err.message };
    if (/net::ERR_|NS_ERROR_|Navigation failed/i.test(err.message)) return { code: 'NAVIGATION_FAILED', message: firstLine };
    return { code: 'STEP_FAILED', message: firstLine };
  }
  return { code: 'STEP_FAILED', message: String(err) };
}

/** Raised when a step ends the run; carries what the run record needs. */
export class StepFailure extends Error {
  constructor(
    readonly error: StepError,
    readonly where: { step: string; node: string; atom: string; attempts: number },
  ) {
    super(error.message);
    this.name = 'StepFailure';
  }
}
