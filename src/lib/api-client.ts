import { AuthError, ForbiddenError, ValidationError, ApiError } from './errors.js'
import { userAgent } from './pkg.js'

const TIMEOUT_MS = 30_000

export const API_BASE = '/v2'

export class ApiClient {
  constructor(
    private baseUrl: string,
    private getToken: () => Promise<string>,
  ) {}

  async get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path)
  }

  async put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PUT', path, body)
  }

  async post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('POST', path, body)
  }

  async patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body)
  }

  async delete<T>(path: string): Promise<T> {
    return this.request<T>('DELETE', path)
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await this.getToken()
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS)

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'User-Agent': userAgent(),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      })

      clearTimeout(timeout)

      if (!response.ok) {
        const responseBody = await response.json().catch(() => undefined)
        this.throwForStatus(response.status, responseBody)
      }

      // 204 No Content (e.g. DELETE) — nothing to parse.
      if (response.status === 204) {
        return undefined as T
      }
      return await response.json() as T
    } catch (error) {
      clearTimeout(timeout)
      if (error instanceof AuthError || error instanceof ForbiddenError || error instanceof ValidationError || error instanceof ApiError) {
        throw error
      }
      throw new ApiError(
        `Network error: Unable to reach CloudSignal API at ${this.baseUrl}`,
        0,
      )
    }
  }

  private throwForStatus(status: number, body: unknown): never {
    const detail = (body as { detail?: unknown })?.detail
    let message = 'Request failed'
    if (typeof detail === 'string') {
      message = detail
    } else if (detail && typeof detail === 'object' && 'message' in detail) {
      const detailMessage = (detail as { message?: unknown }).message
      if (typeof detailMessage === 'string') message = detailMessage
    }

    switch (status) {
      case 401:
        throw new AuthError(message)
      case 403:
        throw new ForbiddenError(message)
      case 422: {
        const errors = Array.isArray(detail) ? detail : []
        throw new ValidationError(message, errors)
      }
      default:
        throw new ApiError(message, status, body)
    }
  }
}
