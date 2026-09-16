import crypto from 'node:crypto'

/**
 * Generate a cryptographically random code verifier (RFC 7636).
 * 43-128 characters, URL-safe. We use 32 random bytes -> 43 base64url chars.
 */
export function generateCodeVerifier(): string {
  return crypto.randomBytes(32).toString('base64url')
}

/**
 * Derive S256 code challenge from code verifier (RFC 7636 Section 4.2).
 * code_challenge = base64url(sha256(code_verifier))
 */
export function generateCodeChallenge(codeVerifier: string): string {
  return crypto.createHash('sha256').update(codeVerifier).digest('base64url')
}

/**
 * Generate a cryptographically random state parameter for CSRF protection.
 */
export function generateState(): string {
  return crypto.randomBytes(32).toString('base64url')
}
