import { ApiClient, API_BASE } from '../../lib/api-client.js'
import { getValidToken } from '../../lib/auth.js'
import { getApiUrl } from '../../lib/config.js'
import type { AclPolicyResponse } from '../../types/index.js'

export interface AclGetOptions {
  pretty?: boolean
  compact?: boolean
}

export async function aclGetCommand(options: AclGetOptions): Promise<void> {
  const client = new ApiClient(getApiUrl(), getValidToken)
  const response = await client.get<AclPolicyResponse | null>(`${API_BASE}/acl-policy`)

  if (!response) {
    console.log('No ACL policy found for this organization.')
    return
  }

  const policy = response.policy

  // Default: pretty when TTY, compact when piped
  const usePretty = options.pretty || (!options.compact && process.stdout.isTTY)
  const json = usePretty
    ? JSON.stringify(policy, null, 2)
    : JSON.stringify(policy)

  process.stdout.write(json + '\n')
}
