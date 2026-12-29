// An error whose message is meant for the person using the admin panel.
export class UserError extends Error {
  constructor(message, status = 400, code = "") { super(message); this.status = status; this.code = code; }
}
