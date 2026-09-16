import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../src/lib/api-client.js', () => ({
  API_BASE: '/v2',
  ApiClient: vi.fn().mockImplementation(() => ({
    get: vi.fn(),
  })),
}))
vi.mock('../../src/lib/auth.js', () => ({
  getValidToken: vi.fn().mockResolvedValue('test-token'),
}))
vi.mock('../../src/lib/config.js', () => ({
  getApiUrl: vi.fn().mockReturnValue('https://api.example.com'),
}))

describe('aclGetCommand', () => {
  let mockGet: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.clearAllMocks()
    const { ApiClient } = await import('../../src/lib/api-client.js')
    mockGet = vi.fn()
    vi.mocked(ApiClient).mockImplementation(() => ({ get: mockGet, put: vi.fn(), post: vi.fn() }) as any)
  })

  it('outputs policy JSON to stdout', async () => {
    const policy = { version: '2', default: 'deny', global: [], rules: [] }
    const response = { id: '1', policy, schema_version: 2 }
    mockGet.mockResolvedValueOnce(response)

    const output: string[] = []
    const mockStdout = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: any) => { output.push(chunk.toString()); return true })

    const { aclGetCommand } = await import('../../src/commands/acl/get.js')
    await aclGetCommand({ pretty: true })

    expect(mockGet).toHaveBeenCalledWith('/v2/acl-policy')
    expect(output.join('')).toContain('"version"')

    mockStdout.mockRestore()
  })
})
