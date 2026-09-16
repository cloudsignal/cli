/**
 * ACL v2 Policy — matches the server's ACLv2Policy Pydantic model.
 * Used by acl get/update/validate commands.
 */
export interface AclPolicy {
  $schema?: string
  version: string
  default: 'deny'
  global?: AclGlobalRule[]
  rules?: AclRule[]
  publishers?: AclPublisher[]
}

export interface AclGlobalRule {
  topic: string
  action: 'sub' | 'pub' | 'pub+sub'
  qos?: number[]
  retain?: boolean
}

export interface AclRule {
  topic: string
  action: 'sub' | 'pub' | 'pub+sub'
  binding?: string
  /** Per-claim-value allow-list. Requires `binding`. */
  binding_values?: string[]
  qos?: number[]
  retain?: boolean
  require_grant?: boolean
  exclusive?: boolean
}

export interface AclPublisher {
  entity: string
  topic: string
}

/**
 * Validation result from POST /v2/acl-policy/validate
 */
export interface ValidationResult {
  valid: boolean
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  info: ValidationIssue[]
}

export interface ValidationIssue {
  level: 'error' | 'warning' | 'info'
  message: string
  path?: string
}

/**
 * Simulation request/result for POST /v2/acl-policy/simulate
 */
export interface SimulationRequest {
  mqtt_user_id: string
  topic: string
  action: 'publish' | 'subscribe'
  qos?: number
  /** Mimic the connection-time client_id binding. */
  client_id?: string
  /** Override the connection-time username binding. */
  username?: string
}

export interface SimulationResult {
  allowed: boolean
  matched_rule: Record<string, unknown> | null
  matched_rule_index: number | null
  matched_rule_bucket: 'global' | 'rules' | null
  reason: string
  binding_values: Record<string, unknown> | null
  grant_status: string | null
}

/**
 * ACL policy response from GET /v2/acl-policy
 */
export interface AclPolicyResponse {
  id: string
  organization_id: string
  name: string
  schema_version: number
  policy: AclPolicy
  is_default: boolean
  created_at: string
  updated_at: string
}

/**
 * Identity-claims response from GET / PATCH /v2/users/{user}/claims
 */
export interface ClaimsResponse {
  user_id: string
  mqtt_username: string
  claims: Record<string, string>
}
