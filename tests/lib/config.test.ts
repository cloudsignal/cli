import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { getConfig, getApiUrl, getCredentials, saveCredentials, deleteCredentials, ensureConfigDir } from '../../src/lib/config.js'

// Use a temp dir for tests so we don't touch the real ~/.cloudsignal
let testDir: string

beforeEach(() => {
  testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cli-test-'))
  vi.stubEnv('CLOUDSIGNAL_HOME', testDir)
})

afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(testDir, { recursive: true, force: true })
})

describe('ensureConfigDir', () => {
  it('creates ~/.cloudsignal/ directory if missing', () => {
    ensureConfigDir()
    expect(fs.existsSync(testDir)).toBe(true)
  })
})

describe('getApiUrl', () => {
  it('returns default URL when no config or env var', () => {
    expect(getApiUrl()).toBe('https://api.cloudsignal.app')
  })

  it('reads from config file', () => {
    fs.mkdirSync(testDir, { recursive: true })
    fs.writeFileSync(path.join(testDir, 'config.json'), JSON.stringify({ api_url: 'https://staging.api.cloudsignal.app' }))
    expect(getApiUrl()).toBe('https://staging.api.cloudsignal.app')
  })

  it('env var overrides config file', () => {
    fs.mkdirSync(testDir, { recursive: true })
    fs.writeFileSync(path.join(testDir, 'config.json'), JSON.stringify({ api_url: 'https://staging.api.cloudsignal.app' }))
    vi.stubEnv('CLOUDSIGNAL_API_URL', 'https://custom.api.example.com')
    expect(getApiUrl()).toBe('https://custom.api.example.com')
  })
})

describe('credentials', () => {
  it('returns null when no credentials file', () => {
    expect(getCredentials()).toBeNull()
  })

  it('saves and reads credentials', () => {
    const creds = { access_token: 'eyJ...', refresh_token: 'abc', expires_at: 1710000000 }
    saveCredentials(creds)
    expect(getCredentials()).toEqual(creds)
  })

  it('sets file permissions to 0600', () => {
    saveCredentials({ access_token: 'x', refresh_token: 'y', expires_at: 0 })
    const credPath = path.join(testDir, 'credentials.json')
    const stats = fs.statSync(credPath)
    // 0o600 = owner read/write only (on Unix; on Windows this check is skipped)
    if (process.platform !== 'win32') {
      expect(stats.mode & 0o777).toBe(0o600)
    }
  })

  it('deletes credentials file', () => {
    saveCredentials({ access_token: 'x', refresh_token: 'y', expires_at: 0 })
    deleteCredentials()
    expect(getCredentials()).toBeNull()
  })

  it('deleteCredentials is idempotent (no error if file missing)', () => {
    expect(() => deleteCredentials()).not.toThrow()
  })
})
