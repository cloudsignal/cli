import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../src/lib/api-client.js', () => ({
  API_BASE: '/v2',
  ApiClient: vi.fn().mockImplementation(() => ({
    get: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  })),
}))
vi.mock('../../src/lib/auth.js', () => ({
  getValidToken: vi.fn().mockResolvedValue('test-token'),
}))
vi.mock('../../src/lib/config.js', () => ({
  getApiUrl: vi.fn().mockReturnValue('https://api.example.com'),
}))

describe('user claims commands', () => {
  let mockGet: ReturnType<typeof vi.fn>
  let mockPatch: ReturnType<typeof vi.fn>
  let mockDelete: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.clearAllMocks()
    const { ApiClient } = await import('../../src/lib/api-client.js')
    mockGet = vi.fn()
    mockPatch = vi.fn()
    mockDelete = vi.fn()
    vi.mocked(ApiClient).mockImplementation(() => ({
      get: mockGet, put: vi.fn(), post: vi.fn(),
      patch: mockPatch, delete: mockDelete,
    }) as any)
  })

  it('show: GETs and prints claim map', async () => {
    mockGet.mockResolvedValueOnce({
      user_id: '550e8400-e29b-41d4-a716-446655440000',
      mqtt_username: 'scout',
      claims: { agent_id: 'scout', channel: 'prod' },
    })

    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { userClaimsShowCommand } = await import('../../src/commands/user/claims/show.js')
    await userClaimsShowCommand('scout', {})

    expect(mockGet).toHaveBeenCalledWith('/v2/users/scout/claims')
    expect(output.some(l => l.includes('agent_id = scout'))).toBe(true)
    expect(output.some(l => l.includes('channel = prod'))).toBe(true)

    vi.restoreAllMocks()
  })

  it('show: empty claims prints "(no claims set)"', async () => {
    mockGet.mockResolvedValueOnce({
      user_id: 'u', mqtt_username: 'scout', claims: {},
    })
    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })
    const { userClaimsShowCommand } = await import('../../src/commands/user/claims/show.js')
    await userClaimsShowCommand('scout', {})
    expect(output.some(l => l.includes('(no claims set)'))).toBe(true)
    vi.restoreAllMocks()
  })

  it('set: parses key=value pairs and PATCHes', async () => {
    mockPatch.mockResolvedValueOnce({
      user_id: 'u', mqtt_username: 'scout',
      claims: { agent_id: 'scout', channel: 'prod' },
    })

    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { userClaimsSetCommand } = await import('../../src/commands/user/claims/set.js')
    await userClaimsSetCommand('scout', ['agent_id=scout', 'channel=prod'], {})

    expect(mockPatch).toHaveBeenCalledWith(
      '/v2/users/scout/claims',
      { agent_id: 'scout', channel: 'prod' },
    )
    expect(output.some(l => l.includes('Updated claims'))).toBe(true)

    vi.restoreAllMocks()
  })

  it('set: rejects assignment without =', async () => {
    const { userClaimsSetCommand } = await import('../../src/commands/user/claims/set.js')
    await expect(userClaimsSetCommand('scout', ['agent_id'], {})).rejects.toThrow(/Invalid assignment/)
  })

  it('set: rejects empty pairs', async () => {
    const { userClaimsSetCommand } = await import('../../src/commands/user/claims/set.js')
    await expect(userClaimsSetCommand('scout', [], {})).rejects.toThrow(/No claim assignments/)
  })

  it('set: rejects duplicate keys', async () => {
    const { userClaimsSetCommand } = await import('../../src/commands/user/claims/set.js')
    await expect(
      userClaimsSetCommand('scout', ['agent_id=a', 'agent_id=b'], {})
    ).rejects.toThrow(/Duplicate key/)
  })

  it('unset: DELETEs the key', async () => {
    mockDelete.mockResolvedValueOnce(undefined)
    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { userClaimsUnsetCommand } = await import('../../src/commands/user/claims/unset.js')
    await userClaimsUnsetCommand('scout', 'agent_id', {})

    expect(mockDelete).toHaveBeenCalledWith('/v2/users/scout/claims/agent_id')
    expect(output.some(l => l.includes('Unset claim "agent_id"'))).toBe(true)

    vi.restoreAllMocks()
  })

  it('show --json: emits raw JSON', async () => {
    const response = { user_id: 'u', mqtt_username: 'scout', claims: { agent_id: 'scout' } }
    mockGet.mockResolvedValueOnce(response)
    const written: string[] = []
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: any) => { written.push(chunk.toString()); return true })
    const { userClaimsShowCommand } = await import('../../src/commands/user/claims/show.js')
    await userClaimsShowCommand('scout', { json: true })
    expect(JSON.parse(written.join(''))).toEqual(response)
    vi.restoreAllMocks()
  })
})
