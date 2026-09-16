import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('../../src/lib/api-client.js', () => ({
  API_BASE: '/v2',
  ApiClient: vi.fn().mockImplementation(() => ({
    post: vi.fn(),
  })),
}))
vi.mock('../../src/lib/auth.js', () => ({
  getValidToken: vi.fn().mockResolvedValue('test-token'),
}))
vi.mock('../../src/lib/config.js', () => ({
  getApiUrl: vi.fn().mockReturnValue('https://api.example.com'),
}))

describe('aclValidateCommand', () => {
  let tmpFile: string
  let mockPost: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.clearAllMocks()
    const { ApiClient } = await import('../../src/lib/api-client.js')
    mockPost = vi.fn()
    vi.mocked(ApiClient).mockImplementation(() => ({ get: vi.fn(), put: vi.fn(), post: mockPost }) as any)
  })

  it('reports valid policy with info summary', async () => {
    const policy = { version: '2', default: 'deny', global: [{ topic: 'test', action: 'sub' }] }
    tmpFile = path.join(os.tmpdir(), `test-policy-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    mockPost.mockResolvedValueOnce({
      valid: true,
      errors: [],
      warnings: [],
      info: [{ level: 'info', message: '1 global rule' }],
    })

    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, {})

    expect(exitCode).toBe(0)
    expect(output.some(l => l.includes('valid'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('reports invalid policy and returns exit code 1', async () => {
    const policy = { version: '2', default: 'deny', global: [{ topic: 'test', action: 'read' }] }
    tmpFile = path.join(os.tmpdir(), `test-policy-bad-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    mockPost.mockResolvedValueOnce({
      valid: false,
      errors: [{ level: 'error', message: 'invalid action "read"', path: 'global[0]' }],
      warnings: [],
      info: [],
    })

    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, {})

    expect(exitCode).toBe(1)
    expect(output.some(l => l.includes('invalid action'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('local-only mode skips server validation', async () => {
    const policy = { version: '2', default: 'deny' }
    tmpFile = path.join(os.tmpdir(), `test-policy-local-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, { localOnly: true })

    expect(mockPost).not.toHaveBeenCalled()
    expect(exitCode).toBe(0)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  // v2.1 schema validation tests

  it('v2.1: {$self} requires binding field', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [{ topic: 'gtm/agents/{$self}/card', action: 'sub' }]
    }
    tmpFile = path.join(os.tmpdir(), `test-policy-v21-self-binding-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, { localOnly: true })

    expect(exitCode).toBe(1)
    expect(output.some(l => l.includes('{$self}') && l.includes('binding'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('v2.1: {$self} with binding "authenticated" is error', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [{ topic: 'gtm/agents/{$self}/card', action: 'sub', binding: 'authenticated' }]
    }
    tmpFile = path.join(os.tmpdir(), `test-policy-v21-self-auth-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, { localOnly: true })

    expect(exitCode).toBe(1)
    expect(output.some(l => l.includes('{$self}') && l.includes('authenticated'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('v2.1: unknown {$<name>} placeholder is error', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [{ topic: 'gtm/orgs/{$org}/inbox', action: 'sub', binding: 'user_id' }]
    }
    tmpFile = path.join(os.tmpdir(), `test-policy-v21-unknown-dollar-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, { localOnly: true })

    expect(exitCode).toBe(1)
    expect(output.some(l => l.includes('{$org}'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('v2.1: literal {var} form is not allowed', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [{ topic: 'gtm/users/{user_id}/inbox', action: 'sub', binding: 'user_id' }]
    }
    tmpFile = path.join(os.tmpdir(), `test-policy-v21-literal-var-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, { localOnly: true })

    expect(exitCode).toBe(1)
    expect(output.some(l => l.includes('{user_id}') && l.includes('v2.1'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('v2.1: {$self} must be a complete topic segment', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [{ topic: 'gtm/agents/prefix-{$self}/card', action: 'sub', binding: 'agent_id' }]
    }
    tmpFile = path.join(os.tmpdir(), `test-policy-v21-self-segment-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, { localOnly: true })

    expect(exitCode).toBe(1)
    expect(output.some(l => l.includes('{$self}') && l.includes('segment'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('v2.1: valid policy passes local schema check', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [
        { topic: 'agents/{$self}/card', action: 'pub+sub', binding: 'agent_id' },
        { topic: 'agents/+/card', action: 'sub', binding: 'authenticated' },
        { topic: 'tasks/{$self}/inbox', action: 'sub', binding: 'agent_id' },
      ]
    }
    tmpFile = path.join(os.tmpdir(), `test-policy-v21-valid-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, { localOnly: true })

    expect(mockPost).not.toHaveBeenCalled()
    expect(exitCode).toBe(0)
    expect(output.some(l => l.includes('valid'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  // require_grant shadow detection
  it('rejects require_grant rule shadowed by earlier permissive rule', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [
        // Broad permit (subsumes everything below)
        { topic: 'chat/+/messages', action: 'pub+sub', binding: 'authenticated' },
        // Narrow require_grant — bypassed by the earlier rule
        { topic: 'chat/{$self}/messages', action: 'pub+sub', binding: 'channel', require_grant: true },
      ]
    }
    tmpFile = path.join(os.tmpdir(), `test-policy-shadow-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, { localOnly: true })

    expect(exitCode).toBe(1)
    expect(output.some(l => l.includes('shadowed') && l.includes('rules[0]'))).toBe(true)
    expect(output.some(l => l.includes('bypassable'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('allows require_grant rule when earlier rule does NOT subsume', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [
        // Earlier rule on different topic shape — does not subsume.
        { topic: 'notifications/+', action: 'sub', binding: 'authenticated' },
        // require_grant on a disjoint topic — fine.
        { topic: 'chat/{$self}/messages', action: 'pub+sub', binding: 'channel', require_grant: true },
      ]
    }
    tmpFile = path.join(os.tmpdir(), `test-policy-no-shadow-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, { localOnly: true })

    expect(exitCode).toBe(0)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  // binding_values validation
  it('rejects binding_values without binding', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [{ topic: 't/+', action: 'pub', binding_values: ['x'] }]
    }
    tmpFile = path.join(os.tmpdir(), `bv-no-binding-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))
    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((m: string) => { output.push(m) })
    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    expect(await aclValidateCommand(tmpFile, { localOnly: true })).toBe(1)
    expect(output.some(l => l.includes('binding_values requires'))).toBe(true)
    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('rejects binding_values with binding: authenticated', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [{ topic: 't/+', action: 'pub', binding: 'authenticated', binding_values: ['x'] }]
    }
    tmpFile = path.join(os.tmpdir(), `bv-auth-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))
    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((m: string) => { output.push(m) })
    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    expect(await aclValidateCommand(tmpFile, { localOnly: true })).toBe(1)
    expect(output.some(l => l.includes("'authenticated'"))).toBe(true)
    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('rejects empty binding_values array', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [{ topic: 't/+', action: 'pub', binding: 'agent_id', binding_values: [] }]
    }
    tmpFile = path.join(os.tmpdir(), `bv-empty-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))
    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((m: string) => { output.push(m) })
    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    expect(await aclValidateCommand(tmpFile, { localOnly: true })).toBe(1)
    expect(output.some(l => l.includes('non-empty array'))).toBe(true)
    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('rejects binding_values containing forbidden chars', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [{ topic: 't/+', action: 'pub', binding: 'agent_id', binding_values: ['ok', 'bad/value'] }]
    }
    tmpFile = path.join(os.tmpdir(), `bv-fwdslash-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))
    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((m: string) => { output.push(m) })
    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    expect(await aclValidateCommand(tmpFile, { localOnly: true })).toBe(1)
    expect(output.some(l => l.includes('forbidden character "/"'))).toBe(true)
    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('valid binding_values policy passes', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [{ topic: 'tools/+/card', action: 'pub', binding: 'agent_id', binding_values: ['worker', 'supervisor'] }]
    }
    tmpFile = path.join(os.tmpdir(), `bv-valid-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))
    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((m: string) => { output.push(m) })
    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    expect(await aclValidateCommand(tmpFile, { localOnly: true })).toBe(0)
    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('earlier rule with binding_values does NOT shadow later require_grant', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [
        // Identity-restricted permit — not a shadow
        { topic: 'chat/+/messages', action: 'pub+sub', binding: 'agent_id', binding_values: ['supervisor'] },
        // require_grant on the same shape — should still be allowed
        { topic: 'chat/{$self}/messages', action: 'pub+sub', binding: 'channel', require_grant: true },
      ]
    }
    tmpFile = path.join(os.tmpdir(), `bv-no-shadow-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))
    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((m: string) => { output.push(m) })
    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    expect(await aclValidateCommand(tmpFile, { localOnly: true })).toBe(0)
    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('pub+sub broad rule shadows narrower pub-only require_grant', async () => {
    const policy = {
      version: '2.1', default: 'deny',
      rules: [
        { topic: 'channel/#', action: 'pub+sub', binding: 'authenticated' },
        { topic: 'channel/{$self}/control', action: 'pub', binding: 'channel', require_grant: true },
      ]
    }
    tmpFile = path.join(os.tmpdir(), `test-policy-shadow-pubsub-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    const output: string[] = []
    vi.spyOn(console, 'error').mockImplementation((msg: string) => { output.push(msg) })

    const { aclValidateCommand } = await import('../../src/commands/acl/validate.js')
    const exitCode = await aclValidateCommand(tmpFile, { localOnly: true })

    expect(exitCode).toBe(1)
    expect(output.some(l => l.includes('shadowed'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })
})
