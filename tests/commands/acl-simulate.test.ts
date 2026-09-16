import { describe, it, expect, vi, beforeEach } from 'vitest'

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

describe('aclSimulateCommand', () => {
  let mockPost: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.clearAllMocks()
    const { ApiClient } = await import('../../src/lib/api-client.js')
    mockPost = vi.fn()
    vi.mocked(ApiClient).mockImplementation(() => ({ get: vi.fn(), put: vi.fn(), post: mockPost }) as any)
  })

  it('prints ALLOWED for matching rule', async () => {
    mockPost.mockResolvedValueOnce({
      allowed: true,
      matched_rule: { topic: 'test/+', action: 'pub+sub' },
      reason: 'Matched global rule',
      binding_values: null,
      grant_status: null,
    })

    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { aclSimulateCommand } = await import('../../src/commands/acl/simulate.js')
    await aclSimulateCommand({
      user: '550e8400-e29b-41d4-a716-446655440000',
      topic: 'test/data',
      action: 'publish',
    })

    expect(mockPost).toHaveBeenCalledWith('/v2/acl-policy/simulate', {
      mqtt_user_id: '550e8400-e29b-41d4-a716-446655440000',
      topic: 'test/data',
      action: 'publish',
      qos: 0,
    })
    expect(output.some(l => l.includes('ALLOWED'))).toBe(true)

    vi.restoreAllMocks()
  })

  it('prints DENIED when no rule matches', async () => {
    mockPost.mockResolvedValueOnce({
      allowed: false,
      matched_rule: null,
      reason: 'No matching rule found, default policy is deny',
      binding_values: null,
      grant_status: null,
    })

    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { aclSimulateCommand } = await import('../../src/commands/acl/simulate.js')
    await aclSimulateCommand({
      user: '550e8400-e29b-41d4-a716-446655440000',
      topic: 'admin/config',
      action: 'subscribe',
    })

    expect(output.some(l => l.includes('DENIED'))).toBe(true)

    vi.restoreAllMocks()
  })
})
