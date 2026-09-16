import { ApiClient, API_BASE } from '../../../lib/api-client.js'
import { getValidToken } from '../../../lib/auth.js'
import { getApiUrl } from '../../../lib/config.js'

export interface ClaimsUnsetOptions {
  json?: boolean
}

export async function userClaimsUnsetCommand(
  identifier: string,
  key: string,
  options: ClaimsUnsetOptions,
): Promise<void> {
  if (!key) {
    throw new Error('Missing claim key to unset')
  }

  const client = new ApiClient(getApiUrl(), getValidToken)
  await client.delete<void>(
    `${API_BASE}/users/${encodeURIComponent(identifier)}/claims/${encodeURIComponent(key)}`,
  )

  if (options.json) {
    process.stdout.write(JSON.stringify({ unset: key, user: identifier }, null, 2) + '\n')
    return
  }

  console.log(`✓ Unset claim "${key}" for ${identifier}`)
}
