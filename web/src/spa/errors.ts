/** Thrown by the `notFound()` / `redirect()` shims inside a loader or page body; handled by the router. */

export class NotFoundError extends Error {
  constructor() {
    super('not found');
  }
}

export class RedirectError extends Error {
  constructor(readonly location: string) {
    super(`redirect to ${location}`);
  }
}
