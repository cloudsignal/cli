import { describe, it, expect, vi, beforeEach } from 'vitest'
import { exchangeAuthorizationCode } from '../../src/lib/oauth-exchange.js'

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

const params = {
  code: 'auth-code',
  codeVerifier: 'verifier',
  redirectUri: 'http://127.0.0.1:1234/callback',
  clientId: 'cloudsignal-cli',
}

beforeEach(() => {
  vi.clearAllMocks()
  mockFetch.mockResolvedValue(new Response('{}', { status: 200 }))
})

describe('exchangeAuthorizationCode', () => {
  it('posts to /v2/oauth/token with the CLI User-Agent', async () => {
    // This is the request that gives the API its adoption denominator, so
    // the header genuinely has to be on THIS call, not just on ApiClient.
    await exchangeAuthorizationCode('https://api.example.com', params)
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.example.com/v2/oauth/token',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'User-Agent': expect.stringMatching(/^cloudsignal-cli\/\S+$/),
        }),
      }),
    )
  })

  it('sends the grant type, code, verifier, redirect_uri and client_id', async () => {
    await exchangeAuthorizationCode('https://api.example.com', params)
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string)
    expect(body).toEqual({
      grant_type: 'authorization_code',
      code: 'auth-code',
      code_verifier: 'verifier',
      redirect_uri: 'http://127.0.0.1:1234/callback',
      client_id: 'cloudsignal-cli',
    })
  })

  it('does NOT send response_type or code_challenge_method', async () => {
    // Explicitly out of scope for this work. Adding either belongs to the
    // separate OAuth hardening effort, which must name its own gating
    // version; slipping it in here would change the compatibility picture
    // the telemetry is meant to measure.
    await exchangeAuthorizationCode('https://api.example.com', params)
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string)
    expect(body).not.toHaveProperty('response_type')
    expect(body).not.toHaveProperty('code_challenge_method')
  })

  it('returns the raw Response so the caller keeps its own error handling', async () => {
    const res = await exchangeAuthorizationCode('https://api.example.com', params)
    expect(res.status).toBe(200)
  })
})
