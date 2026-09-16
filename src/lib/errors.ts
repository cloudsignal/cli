export class ApiError extends Error {
  readonly name = 'ApiError'
  constructor(
    message: string,
    public readonly status: number,
    public readonly body?: unknown,
  ) {
    super(message)
  }
}

export class AuthError extends Error {
  readonly name = 'AuthError'
  readonly status = 401
  constructor(message: string) {
    super(message)
  }
}

export class ForbiddenError extends Error {
  readonly name = 'ForbiddenError'
  readonly status = 403
  constructor(message: string) {
    super(message)
  }
}

export interface ValidationIssue {
  level: 'error' | 'warning' | 'info'
  message: string
  path?: string
}

export class ValidationError extends Error {
  readonly name = 'ValidationError'
  readonly status = 422
  constructor(
    message: string,
    public readonly errors: ValidationIssue[],
  ) {
    super(message)
  }
}
