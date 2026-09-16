import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {
  normalizeApiBase,
  readPolicy,
  writePolicy,
  readNotice,
  writeNotice,
} from '../../src/lib/version-cache.js'

let testDir: string
const NOW = 1_757_800_000
const KEY = 'https://api.cloudsignal.app'

beforeEach(() => {
  testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cli-vc-'))
  vi.stubEnv('CLOUDSIGNAL_HOME', testDir)
})

afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(testDir, { recursive: true, force: true })
})

function policy(over: Partial<Parameters<typeof writePolicy>[1]> = {}) {
  return {
    min_version: '0.2.0',
    latest_version: '0.3.1',
    message: null,
    fetched_at: NOW,
    ...over,
  }
}

describe('normalizeApiBase', () => {
  it('lowercases the host and drops a trailing slash', () => {
    expect(normalizeApiBase('https://API.CloudSignal.App/')).toBe('https://api.cloudsignal.app')
  })

  it('drops a default port', () => {
    expect(normalizeApiBase('https://api.cloudsignal.app:443')).toBe('https://api.cloudsignal.app')
    expect(normalizeApiBase('http://localhost:80')).toBe('http://localhost')
  })

  it('keeps a non-default port', () => {
    expect(normalizeApiBase('http://localhost:8000')).toBe('http://localhost:8000')
  })

  it('PRESERVES the pathname, so two bases on one host stay distinct', () => {
    expect(normalizeApiBase('https://host/prod')).toBe('https://host/prod')
    expect(normalizeApiBase('https://host/staging')).toBe('https://host/staging')
    expect(normalizeApiBase('https://host/prod')).not.toBe(normalizeApiBase('https://host/staging'))
  })

  it('rejects a non-http scheme and unparseable input', () => {
    expect(normalizeApiBase('ftp://host')).toBeNull()
    expect(normalizeApiBase('not a url')).toBeNull()
    expect(normalizeApiBase('')).toBeNull()
  })
})

describe('policy round-trip', () => {
  it('returns null when absent', () => {
    expect(readPolicy(KEY, NOW)).toBeNull()
  })

  it('writes then reads back', () => {
    writePolicy(KEY, policy())
    expect(readPolicy(KEY, NOW)).toEqual(policy())
  })

  it('writes the file 0600 inside a 0700 directory', () => {
    writePolicy(KEY, policy())
    const dir = path.join(testDir, 'version-cache')
    const files = fs.readdirSync(dir)
    expect(files).toHaveLength(1)
    expect(fs.statSync(path.join(dir, files[0])).mode & 0o777).toBe(0o600)
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700)
  })

  it('ignores a corrupt file', () => {
    writePolicy(KEY, policy())
    const dir = path.join(testDir, 'version-cache')
    const f = path.join(dir, fs.readdirSync(dir)[0])
    fs.writeFileSync(f, '{not json')
    expect(readPolicy(KEY, NOW)).toBeNull()
  })

  it('ignores an unrecognized schema', () => {
    writePolicy(KEY, policy())
    const dir = path.join(testDir, 'version-cache')
    const f = path.join(dir, fs.readdirSync(dir)[0])
    const raw = JSON.parse(fs.readFileSync(f, 'utf-8'))
    fs.writeFileSync(f, JSON.stringify({ ...raw, schema: 99 }))
    expect(readPolicy(KEY, NOW)).toBeNull()
  })

  it('ignores an entry whose stored cache_key does not match', () => {
    writePolicy(KEY, policy())
    const dir = path.join(testDir, 'version-cache')
    const f = path.join(dir, fs.readdirSync(dir)[0])
    const raw = JSON.parse(fs.readFileSync(f, 'utf-8'))
    fs.writeFileSync(f, JSON.stringify({ ...raw, cache_key: 'https://elsewhere' }))
    expect(readPolicy(KEY, NOW)).toBeNull()
  })

  it('treats a non-finite fetched_at as absent', () => {
    writePolicy(KEY, policy())
    const dir = path.join(testDir, 'version-cache')
    const f = path.join(dir, fs.readdirSync(dir)[0])
    const raw = JSON.parse(fs.readFileSync(f, 'utf-8'))
    fs.writeFileSync(f, JSON.stringify({ ...raw, fetched_at: 'soon' }))
    expect(readPolicy(KEY, NOW)).toBeNull()
  })

  it('treats a far-future fetched_at as absent', () => {
    writePolicy(KEY, policy({ fetched_at: NOW + 86_400 * 3 }))
    expect(readPolicy(KEY, NOW)).toBeNull()
  })

  it('does not overwrite a newer policy with an older one', () => {
    writePolicy(KEY, policy({ fetched_at: NOW, min_version: '0.2.0' }))
    writePolicy(KEY, policy({ fetched_at: NOW - 60, min_version: '9.9.9' }))
    expect(readPolicy(KEY, NOW)!.min_version).toBe('0.2.0')
  })

  it('keeps two bases that differ only by path separate', () => {
    const prod = normalizeApiBase('https://host/prod')!
    const staging = normalizeApiBase('https://host/staging')!
    writePolicy(prod, policy({ min_version: '1.0.0' }))
    writePolicy(staging, policy({ min_version: '2.0.0' }))
    expect(readPolicy(prod, NOW)!.min_version).toBe('1.0.0')
    expect(readPolicy(staging, NOW)!.min_version).toBe('2.0.0')
  })

  it('evicts the oldest fetched_at beyond 10 policy files', () => {
    for (let i = 0; i < 12; i++) {
      writePolicy(`https://host-${i}`, policy({ fetched_at: NOW + i }))
    }
    const dir = path.join(testDir, 'version-cache')
    const policies = fs.readdirSync(dir).filter((f) => f.endsWith('.policy.json'))
    expect(policies.length).toBeLessThanOrEqual(10)
    expect(readPolicy('https://host-0', NOW + 20)).toBeNull()
    expect(readPolicy('https://host-11', NOW + 20)).not.toBeNull()
  })
})

describe('notice state is independent of policy', () => {
  it('round-trips', () => {
    writeNotice(KEY, { notice_shown_at: NOW, notice_shown_for: '0.3.1' })
    expect(readNotice(KEY, NOW)).toEqual({ notice_shown_at: NOW, notice_shown_for: '0.3.1' })
  })

  it('a missing sidecar beside a valid policy is no notice, not a corrupt cache', () => {
    writePolicy(KEY, policy())
    expect(readNotice(KEY, NOW)).toBeNull()
    expect(readPolicy(KEY, NOW)).not.toBeNull()
  })

  it('REGRESSION: a notice write cannot restore a stale floor', () => {
    // A refresh lowers the floor...
    writePolicy(KEY, policy({ min_version: '0.2.0', fetched_at: NOW }))
    // ...while another invocation, holding an older snapshot, records a
    // notice. With policy and notice in one file the stale 9.9.9 floor
    // would come back. Split files make that impossible.
    writeNotice(KEY, { notice_shown_at: NOW, notice_shown_for: '0.3.1' })
    expect(readPolicy(KEY, NOW)!.min_version).toBe('0.2.0')
  })

  it('STRUCTURAL: policy and notice are physically separate files, each holding only its own state', () => {
    // The sequential test above would also pass for a combined-file
    // implementation that happened to merge correctly. This one cannot:
    // it asserts the on-disk shape that makes the race impossible.
    writePolicy(KEY, policy())
    writeNotice(KEY, { notice_shown_at: NOW, notice_shown_for: '0.3.1' })
    const dir = path.join(testDir, 'version-cache')
    const names = fs.readdirSync(dir).sort()
    expect(names).toHaveLength(2)
    expect(names.filter((n) => n.endsWith('.policy.json'))).toHaveLength(1)
    expect(names.filter((n) => n.endsWith('.notice.json'))).toHaveLength(1)

    const policyRaw = JSON.parse(
      fs.readFileSync(path.join(dir, names.find((n) => n.endsWith('.policy.json'))!), 'utf-8'),
    )
    const noticeRaw = JSON.parse(
      fs.readFileSync(path.join(dir, names.find((n) => n.endsWith('.notice.json'))!), 'utf-8'),
    )
    expect(policyRaw).not.toHaveProperty('notice_shown_at')
    expect(policyRaw).not.toHaveProperty('notice_shown_for')
    expect(noticeRaw).not.toHaveProperty('min_version')
    expect(noticeRaw).not.toHaveProperty('latest_version')
  })

  it('a stale existing entry 25 hours in the future does not block a valid refresh', () => {
    // The 48-hour window bug: writePolicy used to read with a widened
    // future tolerance, so this entry looked valid to the guard, was seen
    // as "newer", and the real refresh was skipped.
    writePolicy(KEY, policy({ fetched_at: NOW + 25 * 3600, min_version: '9.9.9' }))
    writePolicy(KEY, policy({ fetched_at: NOW, min_version: '0.2.0' }))
    expect(readPolicy(KEY, NOW)!.min_version).toBe('0.2.0')
  })

  it('evicting a policy removes its notice sidecar too', () => {
    for (let i = 0; i < 12; i++) {
      const k = `https://host-${i}`
      writePolicy(k, policy({ fetched_at: NOW + i }))
      writeNotice(k, { notice_shown_at: NOW + i, notice_shown_for: '0.3.1' })
    }
    const dir = path.join(testDir, 'version-cache')
    const notices = fs.readdirSync(dir).filter((f) => f.endsWith('.notice.json'))
    expect(notices.length).toBeLessThanOrEqual(10)
    expect(readNotice('https://host-0', NOW + 20)).toBeNull()
  })

  // NOTE ON CONCURRENCY TESTING, so nobody adds a reassuring fake one later.
  //
  // writePolicy is fully synchronous, so two `Promise.all` callbacks in one
  // process CANNOT interleave: each runs to completion before yielding. A
  // test that wraps writePolicy in async IIFEs and calls it a concurrency
  // test proves nothing, and a naive writeFileSync implementation with no
  // temp file would pass it. An earlier draft of this file contained exactly
  // that, and it was removed rather than left as false assurance.
  //
  // What is actually relied on is rename(2) atomicity, an OS guarantee, not
  // something a unit test can demonstrate. So the tests below assert the
  // MECHANISM that guarantee depends on: rename IS used, its source is a
  // uniquely named temp file in the same directory, it is cleaned up, and a
  // leftover temp never corrupts a read.
  //
  // Genuine multi-process concurrency is NOT covered anywhere in this suite.
  // Task 6's binary tests run one child at a time, so they do not cover it
  // either; saying otherwise would be false assurance.

  it('writes via a temp file and renames it over the target', () => {
    // Asserts the MECHANISM, not just its absence of litter. A naive
    // writeFileSync(target) implementation passes every other test in this
    // block; only this one fails it.
    const renameSpy = vi.spyOn(fs, 'renameSync')
    try {
      writePolicy(KEY, policy())
      expect(renameSpy).toHaveBeenCalledTimes(1)
      const [from, to] = renameSpy.mock.calls[0] as [string, string]
      expect(path.basename(String(from))).toMatch(/^\.tmp-/)
      expect(path.dirname(String(from))).toBe(path.dirname(String(to)))
      expect(String(to)).toMatch(/\.policy\.json$/)
    } finally {
      renameSpy.mockRestore()
    }
  })

  it('leaves no temp litter behind', () => {
    writePolicy(KEY, policy())
    const dir = path.join(testDir, 'version-cache')
    const leftovers = fs.readdirSync(dir).filter((f) => f.startsWith('.tmp-'))
    expect(leftovers).toEqual([])
  })

  it('the target file is valid JSON after many successive writes', () => {
    const dir = path.join(testDir, 'version-cache')
    for (let i = 0; i < 40; i++) {
      writePolicy(KEY, policy({ fetched_at: NOW + i, message: 'x'.repeat(2000) }))
      const target = fs.readdirSync(dir).find((f) => f.endsWith('.policy.json'))!
      expect(() => JSON.parse(fs.readFileSync(path.join(dir, target), 'utf-8'))).not.toThrow()
    }
    expect(readPolicy(KEY, NOW + 100)!.fetched_at).toBe(NOW + 39)
  })

  it('a stale leftover temp file from a crashed write is ignored by reads', () => {
    writePolicy(KEY, policy())
    const dir = path.join(testDir, 'version-cache')
    fs.writeFileSync(path.join(dir, '.tmp-999-abandoned'), '{ truncated')
    expect(readPolicy(KEY, NOW)!.min_version).toBe('0.2.0')
  })

  it('writes to different bases do not disturb each other', () => {
    const a = 'https://host-a'
    const b = 'https://host-b'
    writePolicy(a, policy({ min_version: '1.0.0' }))
    writePolicy(b, policy({ min_version: '2.0.0' }))
    writePolicy(a, policy({ min_version: '1.0.1', fetched_at: NOW + 1 }))
    expect(readPolicy(a, NOW + 5)!.min_version).toBe('1.0.1')
    expect(readPolicy(b, NOW + 5)!.min_version).toBe('2.0.0')
  })

  it('treats a far-future notice_shown_at as absent so notices are not suppressed forever', () => {
    writeNotice(KEY, { notice_shown_at: NOW + 86_400 * 3, notice_shown_for: '0.3.1' })
    expect(readNotice(KEY, NOW)).toBeNull()
  })
})

describe('prune', () => {
  it('a far-future cache file cannot evict the policy just fetched', () => {
    // REGRESSION: prune() once ranked any finite fetched_at as a valid sort
    // key, so files written under a clock a week ahead outranked every real
    // entry. A freshly fetched policy was then the "oldest" and was deleted
    // the moment it landed, leaving later offline invocations with no cached
    // floor to enforce.
    const FAR_FUTURE = NOW + 86_400 * 7
    for (let i = 0; i < 10; i++) {
      writePolicy(`https://skewed-${i}.example`, policy({ fetched_at: FAR_FUTURE + i }))
    }
    const dir = path.join(testDir, 'version-cache')
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.policy.json'))).toHaveLength(10)

    writePolicy(KEY, policy({ min_version: '9.9.9' }))

    const survivor = readPolicy(KEY, NOW)
    expect(survivor).not.toBeNull()
    expect(survivor!.min_version).toBe('9.9.9')
  })

  it('still evicts the oldest VALID entry first once the cap is exceeded', () => {
    for (let i = 0; i < 11; i++) {
      writePolicy(`https://base-${i}.example`, policy({ fetched_at: NOW + i }))
    }
    // base-0 is the oldest of eleven otherwise-valid entries.
    expect(readPolicy('https://base-0.example', NOW + 100)).toBeNull()
    expect(readPolicy('https://base-1.example', NOW + 100)).not.toBeNull()
    expect(readPolicy('https://base-10.example', NOW + 100)).not.toBeNull()
  })
})

describe('failures are silent', () => {
  it('does not throw when the config dir cannot be created', () => {
    const blocker = path.join(testDir, 'blocked')
    fs.writeFileSync(blocker, 'i am a file, not a directory')
    vi.stubEnv('CLOUDSIGNAL_HOME', blocker)
    expect(() => writePolicy(KEY, policy())).not.toThrow()
    expect(readPolicy(KEY, NOW)).toBeNull()
  })
})
