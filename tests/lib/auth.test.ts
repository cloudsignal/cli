import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

let testDir: string

beforeEach(() => {
  testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cli-auth-'))
  vi.stubEnv('CLOUDSIGNAL_HOME', testDir)
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(testDir, { recursive: true, force: true })
})

// Helper: create a fake JWT with given payload
function fakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${header}.${body}.fakesig`
}

describe('getValidToken', () => {
  it('throws AuthError when not logged in', async () => {
    const { getValidToken } = await import('../../src/lib/auth.js')
    await expect(getValidToken()).rejects.toThrow('Not logged in')
  })

  it('returns stored token when not expired', async () => {
    const { getValidToken } = await import('../../src/lib/auth.js')
    const { saveCredentials } = await import('../../src/lib/config.js')
    const token = fakeJwt({ email: 'test@example.com', exp: Math.floor(Date.now() / 1000) + 3600 })
    saveCredentials({ access_token: token, refresh_token: 'refresh', expires_at: Math.floor(Date.now() / 1000) + 3600 })
    const result = await getValidToken()
    expect(result).toBe(token)
  })
})

describe('decodeJwt', () => {
  it('decodes JWT payload', async () => {
    const { decodeJwt } = await import('../../src/lib/auth.js')
    const token = fakeJwt({ email: 'test@example.com', org_id: 'org-uuid', exp: 9999999999 })
    const payload = decodeJwt(token)
    expect(payload.email).toBe('test@example.com')
    expect(payload.org_id).toBe('org-uuid')
  })
})

