import { ApiClient, API_BASE } from '../../../lib/api-client.js'
import { getValidToken } from '../../../lib/auth.js'
import { getApiUrl } from '../../../lib/config.js'
import type { ClaimsResponse } from '../../../types/index.js'

export interface ClaimsSetOptions {
  json?: boolean
}

export async function userClaimsSetCommand(
  identifier: string,
  pairs: string[],
  options: ClaimsSetOptions,
): Promise<void> {
  if (pairs.length === 0) {
    throw new Error('No claim assignments given. Use: claims set <user> key=value [...]')
  }

  const body: Record<string, string> = {}
  for (const raw of pairs) {
    const eq = raw.indexOf('=')
    if (eq <= 0) {
      throw new Error(`Invalid assignment "${raw}". Expected key=value`)
    }
    const key = raw.slice(0, eq).trim()
    const value = raw.slice(eq + 1)
    if (!key) {
      throw new Error(`Invalid assignment "${raw}". Empty key`)
    }
    if (key in body) {
      throw new Error(`Duplicate key "${key}" in assignments`)
    }
    body[key] = value
  }

  const client = new ApiClient(getApiUrl(), getValidToken)
  const response = await client.patch<ClaimsResponse>(
    `${API_BASE}/users/${encodeURIComponent(identifier)}/claims`,
    body,
  )

  if (options.json) {
    process.stdout.write(JSON.stringify(response, null, 2) + '\n')
    return
  }

  console.log(`✓ Updated claims for ${response.mqtt_username}`)
  for (const key of Object.keys(body).sort()) {
    console.log(`  ${key} = ${response.claims[key] ?? '(unset)'}`)
  }
}
