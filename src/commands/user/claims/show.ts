import { ApiClient, API_BASE } from '../../../lib/api-client.js'
import { getValidToken } from '../../../lib/auth.js'
import { getApiUrl } from '../../../lib/config.js'
import type { ClaimsResponse } from '../../../types/index.js'

export interface ClaimsShowOptions {
  json?: boolean
}

export async function userClaimsShowCommand(
  identifier: string,
  options: ClaimsShowOptions,
): Promise<void> {
  const client = new ApiClient(getApiUrl(), getValidToken)
  const response = await client.get<ClaimsResponse>(
    `${API_BASE}/users/${encodeURIComponent(identifier)}/claims`,
  )

  if (options.json) {
    process.stdout.write(JSON.stringify(response, null, 2) + '\n')
    return
  }

  console.log(`User: ${response.mqtt_username} (${response.user_id})`)
  const keys = Object.keys(response.claims)
  if (keys.length === 0) {
    console.log('  (no claims set)')
    return
  }
  for (const key of keys.sort()) {
    console.log(`  ${key} = ${response.claims[key]}`)
  }
}
