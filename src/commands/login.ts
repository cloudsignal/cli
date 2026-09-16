import http from 'node:http'
import { exec } from 'node:child_process'
import { generateCodeVerifier, generateCodeChallenge, generateState } from '../lib/pkce.js'
import { decodeJwt } from '../lib/auth.js'
import { getConfig, getApiUrl, saveCredentials } from '../lib/config.js'
import { exchangeAuthorizationCode } from '../lib/oauth-exchange.js'

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000 // 5 minutes
const DEFAULT_DASHBOARD_URL = 'https://dashboard.cloudsignal.app'
const CLIENT_ID = 'cloudsignal-cli'

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function callbackPage(status: 'success' | 'error', message: string): string {
  const isSuccess = status === 'success'
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>CloudSignal CLI — ${isSuccess ? 'Authenticated' : 'Error'}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #fafafa;
      color: #171717;
    }
    .card {
      text-align: center;
      max-width: 400px;
      padding: 48px 32px;
      background: #fff;
      border: 1px solid #e5e5e5;
      border-radius: 12px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.04);
    }
    .icon {
      width: 48px;
      height: 48px;
      margin: 0 auto 20px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 24px;
    }
    .icon-success { background: #dcfce7; color: #16a34a; }
    .icon-error { background: #fee2e2; color: #dc2626; }
    h1 { font-size: 20px; font-weight: 600; margin-bottom: 8px; }
    p { font-size: 14px; color: #737373; line-height: 1.5; }
    .hint {
      margin-top: 24px;
      padding-top: 20px;
      border-top: 1px solid #e5e5e5;
      font-size: 13px;
      color: #a3a3a3;
    }
    .hint code {
      background: #f5f5f5;
      padding: 2px 6px;
      border-radius: 4px;
      font-family: 'SF Mono', Monaco, Consolas, monospace;
      font-size: 12px;
      color: #525252;
    }
    .brand {
      margin-top: 20px;
      font-size: 12px;
      color: #d4d4d4;
      letter-spacing: 0.5px;
      text-transform: uppercase;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon ${isSuccess ? 'icon-success' : 'icon-error'}">${isSuccess ? '&#10003;' : '&#10007;'}</div>
    <h1>${isSuccess ? 'You\'re authenticated' : 'Authentication failed'}</h1>
    <p>${escapeHtml(message)}</p>
    ${isSuccess
      ? '<div class="hint">You can close this tab and return to your terminal.</div>'
      : '<div class="hint">Close this tab and run <code>cloudsignal login</code> to try again.</div>'
    }
    <div class="brand">CloudSignal</div>
  </div>
</body>
</html>`
}

function openBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? 'open'
    : process.platform === 'win32' ? 'start'
    : 'xdg-open'
  exec(`${cmd} "${url}"`)
}

export async function loginCommand(): Promise<void> {
  // Generate PKCE parameters
  const codeVerifier = generateCodeVerifier()
  const codeChallenge = generateCodeChallenge(codeVerifier)
  const state = generateState()

  // Start local HTTP server on a random port
  const server = http.createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  const redirectUri = `http://127.0.0.1:${port}/callback`

  // Determine dashboard URL
  const config = getConfig()
  const dashboardUrl = process.env.CLOUDSIGNAL_DASHBOARD_URL
    || config.dashboard_url
    || DEFAULT_DASHBOARD_URL

  // Build authorization URL with PKCE params
  const params = new URLSearchParams({
    redirect_uri: redirectUri,
    state,
    code_challenge: codeChallenge,
    client_id: CLIENT_ID,
  })
  const loginUrl = `${dashboardUrl}/auth/cli?${params.toString()}`

  console.log('Opening browser to log in...')
  console.log(`\nIf the browser doesn't open, visit:\n${loginUrl}\n`)
  openBrowser(loginUrl)
  console.log('Waiting for authentication...')

  // Wait for the callback with authorization code
  const authCode = await new Promise<{ code: string; returnedState: string }>((resolve, reject) => {
    const timeout = setTimeout(() => {
      server.close()
      reject(new Error('Login timed out after 5 minutes. Try again.'))
    }, LOGIN_TIMEOUT_MS)

    server.on('request', (req, res) => {
      const url = new URL(req.url!, `http://127.0.0.1:${port}`)

      if (url.pathname === '/callback') {
        const code = url.searchParams.get('code')
        const returnedState = url.searchParams.get('state')
        const error = url.searchParams.get('error')

        if (error) {
          res.writeHead(400, { 'Content-Type': 'text/html' })
          res.end(callbackPage('error', error))
          clearTimeout(timeout)
          server.close()
          reject(new Error(`Login failed: ${error}`))
          return
        }

        if (code && returnedState) {
          res.writeHead(200, { 'Content-Type': 'text/html' })
          res.end(callbackPage('success', 'Your CLI session is now active.'))
          clearTimeout(timeout)
          server.close()
          resolve({ code, returnedState })
        } else {
          res.writeHead(400, { 'Content-Type': 'text/html' })
          res.end(callbackPage('error', 'Missing authorization data from the dashboard.'))
          clearTimeout(timeout)
          server.close()
          reject(new Error('Login failed: missing authorization code from dashboard'))
        }
      }
    })
  })

  // Validate state (CSRF protection)
  if (authCode.returnedState !== state) {
    throw new Error('Login failed: state mismatch (possible CSRF attack). Try again.')
  }

  // Exchange authorization code for tokens
  console.log('Exchanging authorization code...')
  const apiUrl = getApiUrl()

  const tokenResponse = await exchangeAuthorizationCode(apiUrl, {
    code: authCode.code,
    codeVerifier,
    redirectUri,
    clientId: CLIENT_ID,
  })

  if (!tokenResponse.ok) {
    const err = (await tokenResponse
      .json()
      .catch(() => ({ error_description: 'Unknown error' }))) as {
      detail?: { error_description?: string }
      error_description?: string
    }
    throw new Error(`Token exchange failed: ${err.detail?.error_description || err.error_description || tokenResponse.statusText}`)
  }

  const tokens = await tokenResponse.json() as {
    access_token: string
    refresh_token: string
    token_type: string
    expires_at: number
  }

  saveCredentials({
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_at: tokens.expires_at,
  })

  const payload = decodeJwt(tokens.access_token)
  console.log(`\u2713 Logged in as ${payload.email || 'unknown'}`)
}
