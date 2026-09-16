import { describe, it, expect } from 'vitest'
import { AuthError, ForbiddenError, ValidationError, ApiError } from '../../src/lib/errors.js'

describe('AuthError', () => {
  it('has status 401 and correct name', () => {
    const err = new AuthError('Token expired')
    expect(err.status).toBe(401)
    expect(err.name).toBe('AuthError')
    expect(err.message).toBe('Token expired')
    expect(err).toBeInstanceOf(Error)
  })
})

describe('ForbiddenError', () => {
  it('has status 403 and correct name', () => {
    const err = new ForbiddenError('Organization is not active')
    expect(err.status).toBe(403)
    expect(err.name).toBe('ForbiddenError')
    expect(err.message).toBe('Organization is not active')
  })
})

describe('ValidationError', () => {
  it('has status 422 and carries validation errors', () => {
    const errors = [
      { level: 'error' as const, message: 'invalid action', path: 'global[0]' },
    ]
    const err = new ValidationError('Policy validation failed', errors)
    expect(err.status).toBe(422)
    expect(err.name).toBe('ValidationError')
    expect(err.errors).toEqual(errors)
  })
})

describe('ApiError', () => {
  it('captures status and optional body', () => {
    const err = new ApiError('Server error', 500, { detail: 'internal' })
    expect(err.status).toBe(500)
    expect(err.name).toBe('ApiError')
    expect(err.body).toEqual({ detail: 'internal' })
  })

  it('works without body', () => {
    const err = new ApiError('Network error: Unable to reach CloudSignal API at https://api.cloudsignal.app', 0)
    expect(err.status).toBe(0)
    expect(err.body).toBeUndefined()
  })
})
