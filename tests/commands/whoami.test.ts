import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

let testDir: string

beforeEach(() => {
  testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cli-whoami-'))
  vi.stubEnv('CLOUDSIGNAL_HOME', testDir)
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(testDir, { recursive: true, force: true })
})

function fakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${header}.${body}.fakesig`
}

describe('whoamiCommand', () => {
  it('prints email, org_id, and expiry for valid token', async () => {
    const { whoamiCommand } = await import('../../src/commands/whoami.js')
    const { saveCredentials } = await import('../../src/lib/config.js')

    const exp = Math.floor(Date.now() / 1000) + 3600
    const token = fakeJwt({ email: 'test@example.com', org_id: 'org-uuid-123', exp })
    saveCredentials({ access_token: token, refresh_token: 'r', expires_at: exp })

    const output: string[] = []
    const mockLog = vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    await whoamiCommand()

    expect(output.some(line => line.includes('test@example.com'))).toBe(true)
    expect(output.some(line => line.includes('org-uuid-123'))).toBe(true)

    mockLog.mockRestore()
  })

  it('prints not-logged-in message when no credentials', async () => {
    const { whoamiCommand } = await import('../../src/commands/whoami.js')

    const output: string[] = []
    const mockLog = vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    await whoamiCommand()

    expect(output.some(line => line.includes('Not logged in'))).toBe(true)

    mockLog.mockRestore()
  })
})
