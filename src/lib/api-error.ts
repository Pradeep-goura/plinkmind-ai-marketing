/** An error with a status and a message that is safe to show. Apart from api.ts, so small modules can use it. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public code = "ERROR", public fields?: Record<string, string>) {
    super(message);
  }
}
