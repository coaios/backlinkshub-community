export class HubError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "HubError";
  }
}

export function notFound(message: string): HubError {
  return new HubError("not_found", message, 404);
}

export function forbidden(message: string): HubError {
  return new HubError("forbidden", message, 403);
}
