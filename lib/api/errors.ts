export const ErrorCodes = {
  OK: 0,
  BAD_REQUEST: 1001,
  NOT_INITIALIZED: 1002,
  UNAUTHORIZED: 2001,
  FORBIDDEN: 2002,
  ACCOUNT_DISABLED: 2003,
  ORG_LEVEL: 2004,
  PERMISSION_ESCALATION: 2005,
  USERNAME_TAKEN: 2006,
  FILE_LIMIT: 3001,
  UNSUPPORTED_TYPE: 3002,
  CHUNK_MISSING: 3003,
  NOT_FOUND: 4001,
  AI_ERROR: 5001,
  STORAGE_ERROR: 5002,
  INTERNAL: 9000,
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

const HTTP_BY_CODE: Record<number, number> = {
  [ErrorCodes.BAD_REQUEST]: 400,
  [ErrorCodes.NOT_INITIALIZED]: 428,
  [ErrorCodes.UNAUTHORIZED]: 401,
  [ErrorCodes.FORBIDDEN]: 403,
  [ErrorCodes.ACCOUNT_DISABLED]: 403,
  [ErrorCodes.ORG_LEVEL]: 403,
  [ErrorCodes.PERMISSION_ESCALATION]: 403,
  [ErrorCodes.USERNAME_TAKEN]: 409,
  [ErrorCodes.FILE_LIMIT]: 413,
  [ErrorCodes.UNSUPPORTED_TYPE]: 415,
  [ErrorCodes.CHUNK_MISSING]: 400,
  [ErrorCodes.NOT_FOUND]: 404,
  [ErrorCodes.AI_ERROR]: 502,
  [ErrorCodes.STORAGE_ERROR]: 500,
  [ErrorCodes.INTERNAL]: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;

  constructor(code: ErrorCode, message: string, httpStatus?: number) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.httpStatus = httpStatus ?? HTTP_BY_CODE[code] ?? 400;
  }
}

export function httpStatusFor(code: number): number {
  return HTTP_BY_CODE[code] ?? 400;
}
