import fs from 'node:fs'
import { ApiClient, API_BASE } from '../../lib/api-client.js'
import { getValidToken } from '../../lib/auth.js'
import { getApiUrl } from '../../lib/config.js'
import type { ValidationResult, AclPolicy } from '../../types/index.js'

// Note: Local validation uses hand-coded checks for v0.1.0 (minimal deps).
// A full JSON Schema validator (e.g., ajv) could replace this in a future version.

export interface ValidateOptions {
  localOnly?: boolean
}

// Reserved {$<name>} built-ins (v2.1+). Only "self" is implemented today.
const RESERVED_DOLLAR_PLACEHOLDERS = new Set(['self'])
// Known binding claim keys (must match the server-side allow-list).
const KNOWN_BINDINGS = new Set(['email', 'user_id', 'agent_id', 'session_id', 'client_id', 'channel', 'username'])

// Shape helpers for `require_grant` shadow detection.
function topicPatternShape(topic: string): string[] {
  if (!topic) return []
  // Replace any {<name>} or {$<name>} placeholder with `+` since both
  // resolve to a per-identity single-segment value at evaluation time.
  return topic.replace(/\{[^}]+\}/g, '+').split('/')
}

function shapeSubsumes(broad: string[], narrow: string[]): boolean {
  let bi = 0, ni = 0
  while (bi < broad.length && ni < narrow.length) {
    const b = broad[bi], n = narrow[ni]
    if (b === '#') return true
    if (b === '+' || b === n) {
      bi++; ni++
      continue
    }
    return false
  }
  if (bi === broad.length && ni === narrow.length) return true
  if (bi < broad.length && broad[bi] === '#' && ni === narrow.length) return true
  return false
}

function validateLocalSchema(policy: AclPolicy): string[] {
  const errors: string[] = []

  if (policy.version !== '2' && policy.version !== '2.1') {
    errors.push('version must be "2" or "2.1"')
  }
  if (policy.default !== 'deny') {
    errors.push('default must be "deny"')
  }

  const isV2_1 = policy.version === '2.1'
  const validActions = ['sub', 'pub', 'pub+sub']
  if (policy.global) {
    for (let i = 0; i < policy.global.length; i++) {
      const rule = policy.global[i]
      if (!rule.topic) errors.push(`global[${i}]: topic is required`)
      if (!validActions.includes(rule.action)) errors.push(`global[${i}]: invalid action "${rule.action}"`)
      if (rule.qos) {
        for (const q of rule.qos) {
          if (q < 0 || q > 2) errors.push(`global[${i}]: qos must be 0, 1, or 2`)
        }
      }
    }
  }

  if (policy.rules) {
    for (let i = 0; i < policy.rules.length; i++) {
      const rule = policy.rules[i]
      const topic = rule.topic || ''
      if (!rule.topic) errors.push(`rules[${i}]: topic is required`)
      if (!validActions.includes(rule.action)) errors.push(`rules[${i}]: invalid action "${rule.action}"`)
      if (rule.qos) {
        for (const q of rule.qos) {
          if (q < 0 || q > 2) errors.push(`rules[${i}]: qos must be 0, 1, or 2`)
        }
      }

      // v2.1 placeholder validation
      const dollarVars = [...topic.matchAll(/\{\$([^}]+)\}/g)]
      const literalVars = [...topic.matchAll(/\{([^$][^}]*)\}/g)]

      for (const m of dollarVars) {
        const name = m[1]
        if (!RESERVED_DOLLAR_PLACEHOLDERS.has(name)) {
          errors.push(`rules[${i}]: unknown placeholder "{$${name}}" — only {$self} is implemented; the {$...} namespace is reserved`)
        }
      }

      if (isV2_1) {
        for (const m of literalVars) {
          errors.push(`rules[${i}]: literal placeholder "{${m[1]}}" is not allowed in v2.1 — use {$self} with binding: "${m[1]}" instead`)
        }
      } else {
        // v2 legacy: literal vars must be known bindings
        for (const m of literalVars) {
          if (!KNOWN_BINDINGS.has(m[1])) {
            errors.push(`rules[${i}]: invalid binding "${m[1]}"`)
          }
        }
      }

      // {$self} validation
      if (topic.includes('{$self}')) {
        if (!rule.binding) {
          errors.push(`rules[${i}]: {$self} in topic requires a "binding" field naming the claim to resolve`)
        } else if (rule.binding === 'authenticated') {
          errors.push(`rules[${i}]: {$self} cannot be used with binding: "authenticated" (no claim to resolve)`)
        }
        // Check {$self} is a complete segment
        for (const seg of topic.split('/')) {
          if (seg.includes('{$self}') && seg !== '{$self}') {
            errors.push(`rules[${i}]: {$self} must be a complete topic segment (got "${seg}"); cannot be embedded mid-segment`)
            break
          }
        }
      } else if (!isV2_1 && rule.binding && !KNOWN_BINDINGS.has(rule.binding) && rule.binding !== 'authenticated') {
        // v2 legacy binding validation (only when no {$self})
        errors.push(`rules[${i}]: invalid binding "${rule.binding}"`)
      }

      // binding_values validation
      const bv = rule.binding_values
      if (bv !== undefined && bv !== null) {
        if (!rule.binding) {
          errors.push(`rules[${i}]: binding_values requires \`binding\` to be set`)
        } else if (rule.binding === 'authenticated') {
          errors.push(`rules[${i}]: binding_values cannot be used with binding: 'authenticated'`)
        }
        if (!Array.isArray(bv) || bv.length === 0) {
          errors.push(`rules[${i}]: binding_values must be a non-empty array of strings`)
        } else {
          for (let vi = 0; vi < bv.length; vi++) {
            const v = bv[vi]
            if (typeof v !== 'string' || v.trim() === '') {
              errors.push(`rules[${i}].binding_values[${vi}]: must be a non-empty string`)
              continue
            }
            for (const ch of ['/', '+', '#', '\x00']) {
              if (v.includes(ch)) {
                const display = ch === '\x00' ? 'null byte' : `"${ch}"`
                errors.push(
                  `rules[${i}].binding_values[${vi}]: forbidden character ${display} ` +
                  `— MQTT topic separators (/, +, #) and null bytes are rejected`
                )
                break
              }
            }
            if (v.length > 256) {
              errors.push(`rules[${i}].binding_values[${vi}]: exceeds 256 chars`)
            }
          }
        }
      }
    }
  }

  // Detect require_grant rules shadowed by an earlier permissive rule.
  // The matcher is first-match-wins, so a broad earlier rule silently
  // bypasses a later require_grant for the same topic shape.
  if (policy.rules) {
    const rulesList = policy.rules
    for (let i = 0; i < rulesList.length; i++) {
      const r = rulesList[i] as { topic?: string; action?: string; require_grant?: boolean }
      if (!r.require_grant) continue
      const narrowAction = r.action || ''
      const narrowShape = topicPatternShape(r.topic || '')
      for (let j = 0; j < i; j++) {
        const earlier = rulesList[j] as { topic?: string; action?: string; require_grant?: boolean; binding_values?: string[] }
        if (earlier.require_grant) continue
        // Earlier rule with binding_values is identity-restricted — not a shadow.
        if (earlier.binding_values && earlier.binding_values.length > 0) continue
        const earlierAction = earlier.action || ''
        const actionOverlaps =
          earlierAction === narrowAction ||
          earlierAction === 'pub+sub' ||
          (narrowAction === 'pub+sub' && (earlierAction === 'pub' || earlierAction === 'sub'))
        if (!actionOverlaps) continue
        const broadShape = topicPatternShape(earlier.topic || '')
        if (shapeSubsumes(broadShape, narrowShape)) {
          errors.push(
            `rules[${i}]: require_grant rule is shadowed by earlier rules[${j}] ` +
            `(${earlier.topic} ${earlierAction}) — the earlier rule grants this topic ` +
            `without require_grant, making the grant requirement bypassable. ` +
            `Tighten the earlier rule or remove it.`
          )
          break
        }
      }
    }
  }

  return errors
}

export async function aclValidateCommand(filePath: string, options: ValidateOptions): Promise<number> {
  let policy: AclPolicy
  try {
    const content = fs.readFileSync(filePath, 'utf-8')
    policy = JSON.parse(content)
  } catch (err) {
    console.error(`Error: Cannot read or parse ${filePath}: ${(err as Error).message}`)
    return 1
  }

  // Strip $schema before validation
  const { $schema, ...policyWithoutSchema } = policy
  policy = policyWithoutSchema as AclPolicy

  const localErrors = validateLocalSchema(policy)
  if (localErrors.length > 0) {
    console.error('✗ Local schema validation failed:')
    for (const err of localErrors) {
      console.error(`  error: ${err}`)
    }
    return 1
  }

  if (options.localOnly) {
    console.log('✓ Policy is valid (local schema check only)')
    return 0
  }

  const client = new ApiClient(getApiUrl(), getValidToken)
  const result = await client.post<ValidationResult>(`${API_BASE}/acl-policy/validate`, policy)

  if (result.valid) {
    const infoParts = result.info.map(i => i.message).join(', ')
    console.log(`✓ Policy is valid${infoParts ? ` (${infoParts})` : ''}`)

    for (const w of result.warnings) {
      console.log(`  warning: ${w.path ? `${w.path} — ` : ''}${w.message}`)
    }
    return 0
  } else {
    console.error('✗ Policy has errors:')
    for (const e of result.errors) {
      console.error(`  error: ${e.path ? `${e.path} — ` : ''}${e.message}`)
    }
    for (const w of result.warnings) {
      console.error(`  warning: ${w.path ? `${w.path} — ` : ''}${w.message}`)
    }
    return 1
  }
}
