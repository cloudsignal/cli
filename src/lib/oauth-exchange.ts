import { userAgent } from './pkg.js'

export interface ExchangeParams {
  code: string
  codeVerifier: string
  redirectUri: string
  clientId: string
}

/**
 * Exchange an authorization code for tokens.
 *
 * Extracted from login.ts so the User-Agent on this specific request can be
 * tested. It matters more than it looks: POST /v2/oauth/token is the only
 * endpoint every CLI login reaches regardless of version, which makes it the
 * denominator for any later compatibility decision.
 *
 * Returns the raw Response; login.ts keeps its existing error handling.
 */
export async function exchangeAuthorizationCode(
  apiUrl: string,
  params: ExchangeParams,
): Promise<Response> {
  return fetch(`${apiUrl}/v2/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': userAgent(),
    },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code: params.code,
      code_verifier: params.codeVerifier,
      redirect_uri: params.redirectUri,
      client_id: params.clientId,
    }),
  })
}
