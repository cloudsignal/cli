import { getCredentials, saveCredentials } from './config.js'
import { AuthError } from './errors.js'

export interface JwtPayload {
  sub?: string
  email?: string
  org_id?: string
  exp?: number
  iss?: string
  [key: string]: unknown
}

/**
 * Decode a JWT payload without verification.
 * The CLI trusts the token because it came from the dashboard directly.
 */
export function decodeJwt(token: string): JwtPayload {
  const parts = token.split('.')
  if (parts.length !== 3) throw new AuthError('Invalid token format')
  const payload = Buffer.from(parts[1], 'base64url').toString('utf-8')
  return JSON.parse(payload)
}

/**
 * Get a valid access token, refreshing if expired.
 * Throws AuthError if not logged in or refresh fails.
 */
export async function getValidToken(): Promise<string> {
  const creds = getCredentials()
  if (!creds) {
    throw new AuthError('Not logged in. Run `cloudsignal login` first.')
  }

  const now = Math.floor(Date.now() / 1000)
  const BUFFER_SECONDS = 60

  // Token still valid
  if (creds.expires_at > now + BUFFER_SECONDS) {
    return creds.access_token
  }

  // Token expired — attempt refresh
  return refreshToken(creds.refresh_token)
}

async function refreshToken(refreshTokenValue: string): Promise<string> {
  const creds = getCredentials()
  if (!creds) throw new AuthError('Not logged in. Run `cloudsignal login` first.')

  // The JWT issuer points to the auth endpoint (proxied through data.cloudsignal.app)
  const payload = decodeJwt(creds.access_token)
  const issuer = payload.iss as string | undefined
  if (!issuer) throw new AuthError('Cannot refresh: token has no issuer. Run `cloudsignal login` again.')

  const response = await fetch(`${issuer}/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshTokenValue }),
  })

  if (!response.ok) {
    throw new AuthError('Session expired. Run `cloudsignal login` again.')
  }

  const data = await response.json() as {
    access_token: string
    refresh_token: string
    expires_in: number
  }

  const now = Math.floor(Date.now() / 1000)
  saveCredentials({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: now + data.expires_in,
  })

  return data.access_token
}
