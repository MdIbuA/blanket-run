export class HttpError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new HttpError(400, 'BAD_REQUEST', msg, details);
export const notFound = (msg) => new HttpError(404, 'NOT_FOUND', msg);
export const conflict = (code, msg, details) => new HttpError(409, code, msg, details);

export const isConditionFailure = (e) => e?.name === 'ConditionalCheckFailedException';
