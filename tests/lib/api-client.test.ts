import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ApiClient } from '../../src/lib/api-client.js'
import { AuthError, ForbiddenError, ValidationError, ApiError } from '../../src/lib/errors.js'

// Mock fetch globally
const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('ApiClient', () => {
  let client: ApiClient
  const getToken = vi.fn().mockResolvedValue('test-token')

  beforeEach(() => {
    vi.clearAllMocks()
    client = new ApiClient('https://api.example.com', getToken)
  })

  it('sends GET with Authorization header', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(200, { data: 'ok' }))
    const result = await client.get('/test')
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.example.com/test',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-token',
        }),
      }),
    )
    expect(result).toEqual({ data: 'ok' })
  })

  it('sends PUT with JSON body', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(200, { saved: true }))
    await client.put('/policy', { version: '2' })
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.example.com/policy',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ version: '2' }),
      }),
    )
  })

  it('throws AuthError on 401', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(401, { detail: 'Invalid token' }))
    await expect(client.get('/test')).rejects.toBeInstanceOf(AuthError)
  })

  it('throws ForbiddenError on 403', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(403, { detail: 'Organization is not active' }))
    await expect(client.get('/test')).rejects.toBeInstanceOf(ForbiddenError)
  })

  it('throws ValidationError on 422', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(422, {
      detail: [{ level: 'error', message: 'bad', path: 'global[0]' }],
    }))
    await expect(client.put('/policy', {})).rejects.toBeInstanceOf(ValidationError)
  })

  it('throws ApiError on 500', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(500, { detail: 'internal error' }))
    await expect(client.get('/test')).rejects.toBeInstanceOf(ApiError)
  })

  it('throws ApiError on network failure', async () => {
    mockFetch.mockRejectedValueOnce(new TypeError('fetch failed'))
    await expect(client.get('/test')).rejects.toBeInstanceOf(ApiError)
  })

  it('sends the CLI User-Agent so the API can attribute the call to a version', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(200, { data: 'ok' }))
    await client.get('/test')
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.example.com/test',
      expect.objectContaining({
        headers: expect.objectContaining({
          'User-Agent': expect.stringMatching(/^cloudsignal-cli\/\S+$/),
        }),
      }),
    )
  })

  it('sends the User-Agent on a mutating request too', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(200, { data: 'ok' }))
    await client.put('/test', { a: 1 })
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.example.com/test',
      expect.objectContaining({
        headers: expect.objectContaining({
          'User-Agent': expect.stringMatching(/^cloudsignal-cli\/\S+$/),
        }),
      }),
    )
  })
})
