import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('../../src/lib/api-client.js', () => ({
  API_BASE: '/v2',
  ApiClient: vi.fn().mockImplementation(() => ({
    put: vi.fn(),
    post: vi.fn(),
  })),
}))
vi.mock('../../src/lib/auth.js', () => ({
  getValidToken: vi.fn().mockResolvedValue('test-token'),
}))
vi.mock('../../src/lib/config.js', () => ({
  getApiUrl: vi.fn().mockReturnValue('https://api.example.com'),
}))

describe('aclUpdateCommand', () => {
  let mockPut: ReturnType<typeof vi.fn>
  let mockPost: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.clearAllMocks()
    const { ApiClient } = await import('../../src/lib/api-client.js')
    mockPut = vi.fn()
    mockPost = vi.fn()
    vi.mocked(ApiClient).mockImplementation(() => ({ get: vi.fn(), put: mockPut, post: mockPost }) as any)
  })

  it('strips $schema and deploys policy', async () => {
    const policy = { $schema: 'https://api.cloudsignal.app/api/v2/schemas/acl/v2.json', version: '2', default: 'deny' }
    const tmpFile = path.join(os.tmpdir(), `test-update-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    mockPut.mockResolvedValueOnce({ id: '1', policy: { version: '2', default: 'deny' } })

    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { aclUpdateCommand } = await import('../../src/commands/acl/update.js')
    await aclUpdateCommand(tmpFile, {})

    // Verify $schema was stripped
    expect(mockPut).toHaveBeenCalledWith('/v2/acl-policy', expect.not.objectContaining({ $schema: expect.anything() }))
    expect(output.some(l => l.includes('deployed successfully'))).toBe(true)

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })

  it('dry-run calls validate endpoint instead of PUT', async () => {
    const policy = { version: '2', default: 'deny' }
    const tmpFile = path.join(os.tmpdir(), `test-dryrun-${Date.now()}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify(policy))

    mockPost.mockResolvedValueOnce({ valid: true, errors: [], warnings: [], info: [] })

    const output: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: string) => { output.push(msg) })

    const { aclUpdateCommand } = await import('../../src/commands/acl/update.js')
    await aclUpdateCommand(tmpFile, { dryRun: true })

    expect(mockPut).not.toHaveBeenCalled()
    expect(mockPost).toHaveBeenCalledWith('/v2/acl-policy/validate', expect.anything())

    fs.unlinkSync(tmpFile)
    vi.restoreAllMocks()
  })
})
