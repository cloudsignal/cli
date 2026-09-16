import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export interface Credentials {
  access_token: string
  refresh_token: string
  expires_at: number
}

interface Config {
  api_url?: string
  dashboard_url?: string
}

const DEFAULT_API_URL = 'https://api.cloudsignal.app'

export function getConfigDir(): string {
  return process.env.CLOUDSIGNAL_HOME || path.join(os.homedir(), '.cloudsignal')
}

export function ensureConfigDir(): void {
  const dir = getConfigDir()
  fs.mkdirSync(dir, { recursive: true })
}

export function getConfig(): Config {
  const configPath = path.join(getConfigDir(), 'config.json')
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8'))
  } catch {
    return {}
  }
}

export function getApiUrl(): string {
  if (process.env.CLOUDSIGNAL_API_URL) {
    return process.env.CLOUDSIGNAL_API_URL
  }
  return getConfig().api_url || DEFAULT_API_URL
}

export function getCredentials(): Credentials | null {
  const credPath = path.join(getConfigDir(), 'credentials.json')
  try {
    return JSON.parse(fs.readFileSync(credPath, 'utf-8'))
  } catch {
    return null
  }
}

export function saveCredentials(creds: Credentials): void {
  ensureConfigDir()
  const credPath = path.join(getConfigDir(), 'credentials.json')
  fs.writeFileSync(credPath, JSON.stringify(creds, null, 2), { mode: 0o600 })
}

export function deleteCredentials(): void {
  const credPath = path.join(getConfigDir(), 'credentials.json')
  try {
    fs.unlinkSync(credPath)
  } catch {
    // File doesn't exist — that's fine
  }
}
