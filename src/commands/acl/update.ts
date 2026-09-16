import fs from 'node:fs'
import { ApiClient, API_BASE } from '../../lib/api-client.js'
import { getValidToken } from '../../lib/auth.js'
import { getApiUrl } from '../../lib/config.js'
import type { AclPolicy, AclPolicyResponse, ValidationResult } from '../../types/index.js'

export interface UpdateOptions {
  skipLocalValidation?: boolean
  dryRun?: boolean
}

export async function aclUpdateCommand(filePath: string, options: UpdateOptions): Promise<void> {
  let raw: Record<string, unknown>
  try {
    const content = fs.readFileSync(filePath, 'utf-8')
    raw = JSON.parse(content)
  } catch (err) {
    throw new Error(`Cannot read or parse ${filePath}: ${(err as Error).message}`)
  }

  // Strip $schema field
  const { $schema, ...policy } = raw

  const client = new ApiClient(getApiUrl(), getValidToken)

  if (options.dryRun) {
    console.log('Validating policy (dry run)...')
    const result = await client.post<ValidationResult>(`${API_BASE}/acl-policy/validate`, policy)
    if (result.valid) {
      console.log('✓ Policy is valid (dry run — not deployed)')
    } else {
      console.error('✗ Policy has errors:')
      for (const e of result.errors) {
        console.error(`  error: ${e.path ? `${e.path} — ` : ''}${e.message}`)
      }
      process.exit(1)
    }
    return
  }

  console.log('Validating policy...')

  if (!options.skipLocalValidation) {
    if ((policy as unknown as AclPolicy).version !== '2') {
      throw new Error('Policy version must be "2"')
    }
    if ((policy as unknown as AclPolicy).default !== 'deny') {
      throw new Error('Policy default must be "deny"')
    }
  }

  console.log('✓ Policy is valid')
  console.log('Deploying policy...')

  await client.put<AclPolicyResponse>(`${API_BASE}/acl-policy`, policy)

  console.log('✓ Policy deployed successfully')
}
