export const ErrorCode = {
  INVALID_REQUEST: "INVALID_REQUEST",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  DUPLICATE_ENTRY: "DUPLICATE_ENTRY",
  DATABASE_ERROR: "DATABASE_ERROR",
} as const;

export function successResponse<T>(data: T) {
  return { success: true as const, data, timestamp: new Date().toISOString() };
}

export function errorResponse(code: string, message: string, details?: unknown) {
  return { success: false as const, error: { code, message, details }, timestamp: new Date().toISOString() };
}
