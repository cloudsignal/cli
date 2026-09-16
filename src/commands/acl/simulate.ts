import { ApiClient, API_BASE } from '../../lib/api-client.js'
import { getValidToken } from '../../lib/auth.js'
import { getApiUrl } from '../../lib/config.js'
import type { SimulationRequest, SimulationResult } from '../../types/index.js'

export interface SimulateOptions {
  user: string
  topic: string
  action: 'publish' | 'subscribe'
  qos?: number
  /** Mimic the connection-time client_id binding. */
  clientId?: string
  /** Override the connection-time username binding (defaults server-side to the user's MQTT username). */
  username?: string
}

export async function aclSimulateCommand(options: SimulateOptions): Promise<void> {
  const client = new ApiClient(getApiUrl(), getValidToken)

  const request: SimulationRequest = {
    mqtt_user_id: options.user,
    topic: options.topic,
    action: options.action,
    qos: options.qos ?? 0,
    ...(options.clientId !== undefined ? { client_id: options.clientId } : {}),
    ...(options.username !== undefined ? { username: options.username } : {}),
  }

  const result = await client.post<SimulationResult>(`${API_BASE}/acl-policy/simulate`, request)

  if (result.allowed) {
    console.log('✓ ALLOWED')
    if (result.matched_rule) {
      const rule = result.matched_rule
      const indexLabel = result.matched_rule_bucket && result.matched_rule_index !== null
        ? `${result.matched_rule_bucket}[${result.matched_rule_index}]`
        : null
      const prefix = indexLabel ? `${indexLabel} — ` : ''
      console.log(`  Matched rule: ${prefix}${rule.topic || 'unknown'} (${rule.action || 'unknown'})`)
    }
    console.log(`  Reason: ${result.reason}`)
  } else {
    console.log('✗ DENIED')
    console.log(`  Reason: ${result.reason}`)
    if (result.matched_rule && result.matched_rule_bucket && result.matched_rule_index !== null) {
      const rule = result.matched_rule
      console.log(`  Matched rule: ${result.matched_rule_bucket}[${result.matched_rule_index}] — ${rule.topic || 'unknown'} (${rule.action || 'unknown'})`)
    }
    if (result.grant_status) {
      console.log(`  Grant status: ${result.grant_status}`)
    }
  }
}
