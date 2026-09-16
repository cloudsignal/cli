import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {
  sanitizeMessage,
  validatePolicyResponse,
  performVersionCheck,
  VersionGateBlocked,
  type CheckDeps,
} from '../../src/lib/version-check.js'
import {
  writePolicy,
  writeNotice,
  readPolicy,
  readNotice,
  normalizeApiBase,
} from '../../src/lib/version-cache.js'

let testDir: string
const NOW = 1_757_800_000
const API = 'https://api.cloudsignal.app'
const KEY = normalizeApiBase(API)!
const ESC = '\u001B'
const BEL = '\u0007'

beforeEach(() => {
  testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cli-vchk-'))
  vi.stubEnv('CLOUDSIGNAL_HOME', testDir)
})

afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(testDir, { recursive: true, force: true })
})

interface Harness {
  deps: CheckDeps
  err: string[]
  bases: string[]
  fetches: number
}

function harness(over: Partial<CheckDeps> = {}, body?: unknown, fail?: Error): Harness {
  const err: string[] = []
  const bases: string[] = []
  const h = { fetches: 0, err, bases } as Harness
  h.deps = {
    installedVersion: '0.1.4',
    apiUrl: API,
    commandName: 'whoami',
    now: () => NOW,
    fetchPolicy: async (base: string) => {
      h.fetches++
      bases.push(base)
      if (fail) throw fail
      return body
    },
    writeErr: (text) => err.push(text),
    isTty: true,
    skipCheck: false,
    debug: false,
    ...over,
  }
  return h
}

/** Runs the check and reports whether it blocked, without leaking the throw. */
async function run(h: Harness): Promise<{ blocked: boolean; required?: string }> {
  try {
    await performVersionCheck(h.deps)
    return { blocked: false }
  } catch (e) {
    if (e instanceof VersionGateBlocked) {
      return { blocked: true, required: e.requiredVersion }
    }
    throw e
  }
}

// =============================================================================
// sanitizeMessage
// =============================================================================

describe('sanitizeMessage', () => {
  it('strips ANSI colour sequences', () => {
    expect(sanitizeMessage(`${ESC}[31mred${ESC}[0m`)).toBe('red')
  })

  it('strips a 256-colour sequence', () => {
    expect(sanitizeMessage(`${ESC}[38;5;196mfancy${ESC}[m`)).toBe('fancy')
  })

  it('strips an OSC sequence terminated by BEL', () => {
    expect(sanitizeMessage(`a${ESC}]0;pwned${BEL}b`)).toBe('ab')
  })

  it('strips an OSC sequence terminated by ST, without eating the rest', () => {
    // The bug this guards: a BEL-only pattern treated ESC-backslash as
    // unterminated OSC and swallowed every following character.
    expect(sanitizeMessage(`a${ESC}]0;pwned${ESC}\\b`)).toBe('ab')
  })

  it('strips a bare Fe escape', () => {
    expect(sanitizeMessage(`${ESC}Xleftover`)).toBe('leftover')
  })

  it('strips control characters including CR, LF, TAB and NUL', () => {
    expect(sanitizeMessage('a\r\nb\tc\u0000d')).toBe('abcd')
  })

  it('truncates to 200 characters', () => {
    expect(sanitizeMessage('x'.repeat(500))).toHaveLength(200)
  })

  it('leaves ordinary text alone', () => {
    expect(sanitizeMessage('Upgrade to 0.2.0 or newer.')).toBe('Upgrade to 0.2.0 or newer.')
  })
})

// =============================================================================
// validatePolicyResponse
// =============================================================================

describe('validatePolicyResponse', () => {
  it('accepts a no-floor response with no optional fields', () => {
    expect(validatePolicyResponse({ min_version: '0.0.0' })).toEqual({
      min_version: '0.0.0', latest_version: null, message: null,
    })
  })

  it('accepts a nonzero floor corroborated by latest_version', () => {
    expect(validatePolicyResponse({ min_version: '0.2.0', latest_version: '0.3.1' })).toEqual({
      min_version: '0.2.0', latest_version: '0.3.1', message: null,
    })
  })

  it('accepts min equal to latest', () => {
    expect(validatePolicyResponse({ min_version: '0.3.1', latest_version: '0.3.1' })).not.toBeNull()
  })

  it('REJECTS a nonzero floor with no latest_version', () => {
    // The client re-checks what the API already guards, so a route
    // regression or a non-conforming self-hosted API cannot slip a bare
    // floor through.
    expect(validatePolicyResponse({ min_version: '999.0.0' })).toBeNull()
  })

  it('REJECTS a nonzero floor above latest_version', () => {
    expect(validatePolicyResponse({ min_version: '0.9.0', latest_version: '0.3.1' })).toBeNull()
  })

  it('compares numerically when checking min against latest', () => {
    expect(validatePolicyResponse({ min_version: '0.9.0', latest_version: '0.10.0' })).not.toBeNull()
  })

  it.each([
    [null], [undefined], ['a string'], [42], [{}],
    [{ min_version: 42 }],
    [{ min_version: 'not-a-version' }],
    [{ min_version: '1.2.3-beta.1' }],
    [{ min_version: '1000000000.0.0' }],
    [{ min_version: ' 0.2.0 ', latest_version: '0.3.1' }],
  ])('rejects %j', (body) => {
    expect(validatePolicyResponse(body)).toBeNull()
  })

  it('drops an unparseable latest_version but keeps a zero floor', () => {
    expect(validatePolicyResponse({ min_version: '0.0.0', latest_version: 'junk' })).toEqual({
      min_version: '0.0.0', latest_version: null, message: null,
    })
  })

  it('sanitizes the message', () => {
    const out = validatePolicyResponse({ min_version: '0.0.0', message: `${ESC}[31mhi${ESC}[0m` })
    expect(out!.message).toBe('hi')
  })
})

// =============================================================================
// Enforcement
// =============================================================================

describe('enforcement', () => {
  it('blocks when installed is below the fetched floor', async () => {
    const h = harness({}, { min_version: '0.2.0', latest_version: '0.3.1' })
    const res = await run(h)
    expect(res).toEqual({ blocked: true, required: '0.2.0' })
    const out = h.err.join('')
    expect(out).toContain('no longer supported')
    expect(out).toContain('0.1.4')
    expect(out).toContain('0.2.0')
    expect(out).toContain('npm install -g @cloudsignal/cli@latest')
  })

  it('runs when installed is exactly at the floor', async () => {
    const h = harness({ installedVersion: '0.2.0' }, { min_version: '0.2.0', latest_version: '0.3.1' })
    expect((await run(h)).blocked).toBe(false)
  })

  it('runs when installed is above the floor', async () => {
    const h = harness({ installedVersion: '0.3.1' }, { min_version: '0.2.0', latest_version: '0.3.1' })
    expect((await run(h)).blocked).toBe(false)
  })

  it('BLOCKS a prerelease of the floor version', async () => {
    const h = harness({ installedVersion: '0.2.0-beta.1' }, { min_version: '0.2.0', latest_version: '0.3.1' })
    expect((await run(h)).blocked).toBe(true)
  })

  it('shows the sanitized server message in the refusal', async () => {
    const h = harness({}, {
      min_version: '0.2.0', latest_version: '0.3.1',
      message: `${ESC}[31mCannot validate iss.${ESC}[0m`,
    })
    await run(h)
    expect(h.err.join('')).toContain('Cannot validate iss.')
    expect(h.err.join('')).not.toContain(ESC)
  })

  it('does not block when our own version is unparseable', async () => {
    const h = harness({ installedVersion: null }, { min_version: '9.9.9', latest_version: '9.9.9' })
    expect((await run(h)).blocked).toBe(false)
  })

  it('writes the refusal to stderr even when stderr is not a TTY', async () => {
    const h = harness({ isTty: false }, { min_version: '0.2.0', latest_version: '0.3.1' })
    expect((await run(h)).blocked).toBe(true)
    expect(h.err.join('')).toContain('no longer supported')
  })

  it('STILL BLOCKS when writing the refusal throws', async () => {
    // Previously a throwing writer skipped the exit call, the caller's
    // catch-all swallowed it, and commander ran the command anyway.
    const h = harness({
      writeErr: () => { throw new Error('EPIPE') },
    }, { min_version: '0.2.0', latest_version: '0.3.1' })
    expect((await run(h)).blocked).toBe(true)
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'plain rejection'],
  ])('STILL BLOCKS when the fetch rejects with %s and debug is on', async (_label, rejection) => {
    // Formatting the rejection must not itself throw. `(err as Error).message`
    // on a null rejection threw inside the catch, escaped refresh, and the
    // hook swallowed it as an ordinary failure.
    writePolicy(KEY, {
      min_version: '0.2.0', latest_version: '0.3.1', message: null, fetched_at: NOW,
    })
    const h = harness({ debug: true })
    h.deps.fetchPolicy = async () => { throw rejection }
    expect((await run(h)).blocked).toBe(true)
  })

  it('STILL BLOCKS when a cached floor, a failed fetch, debug, and a throwing writer combine', async () => {
    // The nastier variant: refresh's own DEBUG diagnostic threw, so the
    // throw escaped refresh before it could return null, re-enforcement
    // never ran, and the hook swallowed it as an ordinary error.
    writePolicy(KEY, {
      min_version: '0.2.0', latest_version: '0.3.1', message: null, fetched_at: NOW,
    })
    const h = harness({
      debug: true,
      writeErr: () => { throw new Error('EPIPE') },
    }, undefined, new Error('offline'))
    expect((await run(h)).blocked).toBe(true)
  })
})

// =============================================================================
// Recovery: a wrong floor must not be a permanent lockout
// =============================================================================

describe('recovery from a bad cached floor', () => {
  function cacheBadFloor() {
    writePolicy(KEY, {
      min_version: '999.0.0', latest_version: '999.0.0', message: null, fetched_at: NOW,
    })
  }

  it('refreshes BEFORE blocking and runs when the floor was lowered', async () => {
    cacheBadFloor()
    const h = harness({}, { min_version: '0.1.0', latest_version: '0.3.1' })
    expect((await run(h)).blocked).toBe(false)
    expect(h.fetches).toBe(1)
  })

  it('still blocks when the refresh fails', async () => {
    cacheBadFloor()
    const h = harness({}, undefined, new Error('network down'))
    expect((await run(h)).blocked).toBe(true)
    expect(h.fetches).toBe(1)
  })

  it('repairs even when CLOUDSIGNAL_SKIP_VERSION_CHECK is set', async () => {
    // Otherwise skip-plus-bad-cache would be the one unrecoverable state.
    cacheBadFloor()
    const h = harness({ skipCheck: true }, { min_version: '0.1.0', latest_version: '0.3.1' })
    expect((await run(h)).blocked).toBe(false)
    expect(h.fetches).toBe(1)
  })

  it('a 0.0.0 floor clears a cached floor entirely', async () => {
    cacheBadFloor()
    const h = harness({}, { min_version: '0.0.0' })
    expect((await run(h)).blocked).toBe(false)
    expect(readPolicy(KEY, NOW)!.min_version).toBe('0.0.0')
  })

  it('a CORRUPT cached floor is treated as absent, not enforced', async () => {
    // readPolicy only checks structure. A nonzero minimum with no
    // latest_version fails the policy contract, so it must not block even
    // when the repair refresh also fails.
    writePolicy(KEY, {
      min_version: '9.9.9', latest_version: null, message: null, fetched_at: NOW,
    })
    const h = harness({}, undefined, new Error('offline'))
    expect((await run(h)).blocked).toBe(false)
  })

  it('a cached floor ABOVE its cached latest is treated as absent', async () => {
    writePolicy(KEY, {
      min_version: '9.9.9', latest_version: '0.3.1', message: null, fetched_at: NOW,
    })
    const h = harness({}, undefined, new Error('offline'))
    expect((await run(h)).blocked).toBe(false)
  })

  it('an unsanitized cached message is sanitized before display', async () => {
    writePolicy(KEY, {
      min_version: '0.2.0',
      latest_version: '0.3.1',
      message: `${ESC}[31mhand edited${ESC}[0m`,
      fetched_at: NOW,
    })
    const h = harness({}, undefined, new Error('offline'))
    expect((await run(h)).blocked).toBe(true)
    expect(h.err.join('')).toContain('hand edited')
    expect(h.err.join('')).not.toContain(ESC)
  })
})

// =============================================================================
// Refresh cadence and request shape
// =============================================================================

describe('refresh cadence', () => {
  const fresh = { min_version: '0.0.0', latest_version: '0.1.4', message: null, fetched_at: NOW }

  it('does not refresh a fresh cache for an ordinary command', async () => {
    writePolicy(KEY, fresh)
    const h = harness({}, { min_version: '0.0.0' })
    await run(h)
    expect(h.fetches).toBe(0)
  })

  it('refreshes when the cache is past the 24h TTL', async () => {
    writePolicy(KEY, { ...fresh, fetched_at: NOW - 86_400 - 1 })
    const h = harness({}, { min_version: '0.0.0' })
    await run(h)
    expect(h.fetches).toBe(1)
  })

  it('ALWAYS refreshes for login, even with a fresh cache', async () => {
    writePolicy(KEY, fresh)
    const h = harness({ commandName: 'login' }, { min_version: '0.0.0' })
    await run(h)
    expect(h.fetches).toBe(1)
  })

  it('skipCheck suppresses a routine refresh', async () => {
    writePolicy(KEY, { ...fresh, fetched_at: NOW - 86_400 - 1 })
    const h = harness({ skipCheck: true }, { min_version: '0.0.0' })
    await run(h)
    expect(h.fetches).toBe(0)
  })

  it('refreshes when there is no cache at all', async () => {
    const h = harness({}, { min_version: '0.0.0' })
    await run(h)
    expect(h.fetches).toBe(1)
  })

  it('refreshes when the cached entry fails the policy contract', async () => {
    // Corrupt means absent, for cadence too, so it gets repaired rather
    // than sitting there unusable until the TTL expires.
    writePolicy(KEY, { min_version: '9.9.9', latest_version: null, message: null, fetched_at: NOW })
    const h = harness({}, { min_version: '0.0.0' })
    await run(h)
    expect(h.fetches).toBe(1)
  })

  it('requests the NORMALIZED base, so a trailing slash cannot produce a double slash', async () => {
    const h = harness({ apiUrl: 'https://api.cloudsignal.app/' }, { min_version: '0.0.0' })
    await run(h)
    expect(h.bases).toEqual(['https://api.cloudsignal.app'])
  })

  it('preserves a path prefix in the requested base', async () => {
    const h = harness({ apiUrl: 'https://host/prod/' }, { min_version: '0.0.0' })
    await run(h)
    expect(h.bases).toEqual(['https://host/prod'])
  })
})

// =============================================================================
// Concurrency: the later-started refresh must win
// =============================================================================

describe('concurrent refreshes', () => {
  it('a slow refresh that STARTED FIRST does not overwrite a fresher policy', async () => {
    // A SHARED, MOVING clock is essential here. With a constant now() per
    // harness, the old completion-stamped implementation also passed: slow A
    // would stamp NOW and fast B would stamp NOW+10 either way. Advancing a
    // shared clock means a completion-stamped A would stamp NOW+20 and win,
    // which is exactly the bug, so this test now actually detects it.
    let clock = NOW
    const now = () => clock

    let releaseA: () => void = () => {}
    const gateA = new Promise<void>((resolve) => { releaseA = resolve })

    const slowFirst = harness({ now }, undefined)
    slowFirst.deps.fetchPolicy = async () => {
      await gateA
      return { min_version: '0.0.0', latest_version: '0.2.0' }
    }

    const pA = run(slowFirst)          // A starts at NOW

    clock = NOW + 10
    const fastSecond = harness({ now }, { min_version: '0.0.0', latest_version: '0.9.9' })
    await run(fastSecond)              // B starts and finishes at NOW+10

    clock = NOW + 20                   // time moves on before A completes
    releaseA()
    await pA

    // A stamped NOW when it STARTED, so B's NOW+10 policy survives.
    const stored = readPolicy(KEY, NOW + 100)!
    expect(stored.latest_version).toBe('0.9.9')
    expect(stored.fetched_at).toBe(NOW + 10)
  })
})

// =============================================================================
// Failures: never introduce a restriction, never print, never throw
// =============================================================================

describe('failures fail open', () => {
  it.each([
    ['a thrown network error', undefined, new Error('ECONNREFUSED')],
    ['a non-object body', 'not json', undefined],
    ['a body missing min_version', { latest_version: '0.3.1' }, undefined],
    ['an unparseable min_version', { min_version: 'junk' }, undefined],
    ['a bare nonzero floor', { min_version: '9.9.9' }, undefined],
  ])('%s does not block, print, or throw with no cached floor', async (_label, body, fail) => {
    const h = harness({}, body, fail as Error | undefined)
    const res = await run(h)
    expect(res.blocked).toBe(false)
    expect(h.err).toEqual([])
  })

  it('preserves a cached policy and does not advance fetched_at on failure', async () => {
    writePolicy(KEY, {
      min_version: '0.0.0', latest_version: '0.3.1', message: null, fetched_at: NOW - 86_400 - 1,
    })
    const h = harness({}, undefined, new Error('down'))
    await run(h)
    const after = readPolicy(KEY, NOW)!
    expect(after.min_version).toBe('0.0.0')
    expect(after.fetched_at).toBe(NOW - 86_400 - 1)
  })

  it('prints the reason when debug is on', async () => {
    const h = harness({ debug: true }, undefined, new Error('ECONNREFUSED'))
    await run(h)
    expect(h.err.join('')).toContain('ECONNREFUSED')
  })

  it('does nothing when the API URL is unparseable', async () => {
    const h = harness({ apiUrl: 'not a url' }, { min_version: '9.9.9', latest_version: '9.9.9' })
    const res = await run(h)
    expect(h.fetches).toBe(0)
    expect(res.blocked).toBe(false)
  })

  it('explains an unparseable API URL under debug, still without blocking', async () => {
    // Section 5.2 promises debug prints the reason a check failed. This was
    // the one early return that printed nothing, and a misconfigured
    // CLOUDSIGNAL_API_URL is the case support would most want the line for.
    const h = harness({ apiUrl: 'not a url', debug: true }, { min_version: '9.9.9' })
    const res = await run(h)
    expect(res.blocked).toBe(false)
    expect(h.fetches).toBe(0)
    expect(h.err.join('')).toContain('version check failed')
  })
})

// =============================================================================
// The notice
// =============================================================================

describe('the notice', () => {
  const policy = { min_version: '0.0.0', latest_version: '0.3.1' }

  it('is shown on stderr when a newer version exists', async () => {
    const h = harness({}, policy)
    await run(h)
    const out = h.err.join('')
    expect(out).toContain('0.3.1')
    expect(out).toContain('npm install -g @cloudsignal/cli@latest')
  })

  it('is suppressed when stderr is not a TTY', async () => {
    const h = harness({ isTty: false }, policy)
    await run(h)
    expect(h.err).toEqual([])
  })

  it('is suppressed when skipCheck is set', async () => {
    const h = harness({ skipCheck: true }, policy)
    await run(h)
    expect(h.err).toEqual([])
  })

  it('is not shown when already at the latest version', async () => {
    const h = harness({ installedVersion: '0.3.1' }, policy)
    await run(h)
    expect(h.err).toEqual([])
  })

  it('is shown at most once per TTL for the same advertised version', async () => {
    writeNotice(KEY, { notice_shown_at: NOW - 60, notice_shown_for: '0.3.1' })
    writePolicy(KEY, { min_version: '0.0.0', latest_version: '0.3.1', message: null, fetched_at: NOW })
    const h = harness({}, policy)
    await run(h)
    expect(h.err).toEqual([])
  })

  it('is re-shown inside the TTL when a NEWER version is advertised', async () => {
    writeNotice(KEY, { notice_shown_at: NOW - 60, notice_shown_for: '0.3.1' })
    const h = harness({}, { min_version: '0.0.0', latest_version: '0.4.0' })
    await run(h)
    expect(h.err.join('')).toContain('0.4.0')
  })

  it('records the version it advertised', async () => {
    const h = harness({}, policy)
    await run(h)
    expect(readNotice(KEY, NOW)).toEqual({ notice_shown_at: NOW, notice_shown_for: '0.3.1' })
  })

  it('is not recorded when it was not written', async () => {
    const h = harness({ isTty: false }, policy)
    await run(h)
    expect(readNotice(KEY, NOW)).toBeNull()
  })

  it('a throwing notice writer resolves normally and records nothing', async () => {
    // The check must not reject just because stderr went away, and a notice
    // that was never seen must not be recorded as shown.
    const h = harness({ writeErr: () => { throw new Error('EPIPE') } }, policy)
    const res = await run(h)
    expect(res.blocked).toBe(false)
    expect(readNotice(KEY, NOW)).toBeNull()
  })

  it('a throwing debug writer does not reject the check', async () => {
    const h = harness({ debug: true, writeErr: () => { throw new Error('EPIPE') } },
      undefined, new Error('offline'))
    await expect(performVersionCheck(h.deps)).resolves.toBeUndefined()
  })

  it('is never shown to a blocked invocation', async () => {
    const h = harness({}, { min_version: '0.2.0', latest_version: '0.3.1' })
    expect((await run(h)).blocked).toBe(true)
    expect(h.err.join('')).not.toContain('A newer version')
  })

  it.each([
    ['a thrown network error', undefined, new Error('ECONNREFUSED')],
    ['a malformed body', 'not json', undefined],
    ['a body missing min_version', { latest_version: '9.9.9' }, undefined],
  ])('is SUPPRESSED when a due refresh failed: %s', async (_label, body, fail) => {
    // A failed endpoint check prints nothing at all. Without this a stale
    // cached latest_version would still be advertised on an invocation
    // whose refresh 404'd or timed out.
    writePolicy(KEY, {
      min_version: '0.0.0', latest_version: '0.3.1', message: null, fetched_at: NOW - 86_400 - 1,
    })
    const h = harness({}, body, fail as Error | undefined)
    await run(h)
    expect(h.err).toEqual([])
    expect(readPolicy(KEY, NOW)!.fetched_at).toBe(NOW - 86_400 - 1)
  })

  it('IS shown from a fresh cache when no refresh was attempted', async () => {
    // The contrast case: suppression is tied to a FAILED refresh, not to
    // using cached data.
    writePolicy(KEY, {
      min_version: '0.0.0', latest_version: '0.3.1', message: null, fetched_at: NOW,
    })
    const h = harness({}, undefined, new Error('should not be called'))
    await run(h)
    expect(h.fetches).toBe(0)
    expect(h.err.join('')).toContain('0.3.1')
  })
})
