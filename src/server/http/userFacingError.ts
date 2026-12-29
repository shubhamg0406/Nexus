/** An error whose message is written for the user and safe to return to them. */
export class UserFacingError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = 'UserFacingError';
  }
}
