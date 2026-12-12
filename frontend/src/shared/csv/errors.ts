/**
 * Describe an expected application failure.
 *
 * Takes: An HTTP status, stable error code, message and optional details.
 * Returns: An AppError that callers can translate into an API response.
 * Expected: Keep unexpected implementation errors separate from expected user errors.
 */
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: object,
  ) {
    super(message);
  }
}
