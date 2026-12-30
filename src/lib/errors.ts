import type { Logger } from "./logger";

const STATUS_BY_CODE = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof STATUS_BY_CODE;

/** An expected failure. The message is shown to the user, so keep internal details in `cause`. */
export class AppError extends Error {
  override readonly name = "AppError";

  constructor(
    readonly code: ErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }

  get status(): number {
    return STATUS_BY_CODE[this.code];
  }
}

/** Turns anything thrown in a route into the API's error format, and logs it. */
export function toErrorResponse(
  error: unknown,
  context: { requestId: string; logger: Logger },
): Response {
  const { requestId, logger } = context;
  const appError =
    error instanceof AppError
      ? error
      : new AppError("INTERNAL_ERROR", "Something went wrong. Please try again.", { cause: error });

  const level = appError.status >= 500 ? "error" : "warn";
  logger[level]("request failed", { requestId, err: appError });

  return Response.json(
    { error: { code: appError.code, message: appError.message, requestId } },
    { status: appError.status },
  );
}
