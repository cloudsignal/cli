import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { Command } from 'commander'
import { buildProgram, VERSION_CHECK_EXEMPT } from '../../src/program.js'
import { VersionGateBlocked } from '../../src/lib/version-check.js'

/**
 * Replace every leaf action with a no-op spy, recursively.
 *
 * This is NOT optional hygiene. buildProgram wires the real command
 * implementations, so parsing without stubbing them would actually run them:
 * `login` opens a browser and a loopback server and blocks, `logout` calls
 * deleteCredentials() against the developer's own ~/.cloudsignal, and
 * `whoami` / `acl get` attempt real auth and can call process.exit. The
 * trailing `.catch(() => {})` does not help, because by then the side effect
 * has already happened.
 */
function stubActions(program: Command): Map<string, ReturnType<typeof vi.fn>> {
  const spies = new Map<string, ReturnType<typeof vi.fn>>()
  const walk = (cmd: Command) => {
    for (const sub of cmd.commands as Command[]) {
      if ((sub.commands as Command[]).length > 0) {
        walk(sub)
      } else {
        const spy = vi.fn()
        sub.action(spy)
        spies.set(sub.name(), spy)
      }
    }
  }
  walk(program)
  return spies
}

let homeDir: string

beforeEach(() => {
  // Belt and braces: even with actions stubbed, nothing in a test may touch
  // the developer's real credentials.
  homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cli-wiring-'))
  vi.stubEnv('CLOUDSIGNAL_HOME', homeDir)
  vi.stubEnv('CLOUDSIGNAL_SKIP_VERSION_CHECK', '1')
})

afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(homeDir, { recursive: true, force: true })
})

function programWith(check: (name: string) => Promise<void>) {
  const program = buildProgram(check)
  program.exitOverride()
  program.configureOutput({ writeOut: () => {}, writeErr: () => {} })
  const spies = stubActions(program)
  return { program, spies }
}

async function parse(program: Command, args: string[]) {
  return program.parseAsync(args, { from: 'user' })
}

describe('the gate is actually wired in', () => {
  it('runs the check for an ordinary command, with the leaf name', async () => {
    const check = vi.fn().mockResolvedValue(undefined)
    const { program } = programWith(check)
    await parse(program, ['whoami']).catch(() => {})
    expect(check).toHaveBeenCalledWith('whoami')
  })

  it('passes the LEAF name for a nested subcommand', async () => {
    const check = vi.fn().mockResolvedValue(undefined)
    const { program } = programWith(check)
    await parse(program, ['acl', 'get']).catch(() => {})
    expect(check).toHaveBeenCalledWith('get')
  })

  it('passes "login" for login, which is the always-refresh path', async () => {
    const check = vi.fn().mockResolvedValue(undefined)
    const { program } = programWith(check)
    await parse(program, ['login']).catch(() => {})
    expect(check).toHaveBeenCalledWith('login')
  })

  it('does NOT run the check for logout', async () => {
    const check = vi.fn().mockResolvedValue(undefined)
    const { program } = programWith(check)
    await parse(program, ['logout']).catch(() => {})
    expect(check).not.toHaveBeenCalled()
  })

  it.each([['--version'], ['--help'], []])('does NOT run the check for %s', async (...args) => {
    const check = vi.fn().mockResolvedValue(undefined)
    const { program } = programWith(check)
    await parse(program, args as string[]).catch(() => {})
    expect(check).not.toHaveBeenCalled()
  })

  it('logout is the only exempt command', () => {
    expect([...VERSION_CHECK_EXEMPT]).toEqual(['logout'])
  })

  it('the stubbed harness really does replace the actions', () => {
    // Guards the guard: if stubActions silently stopped matching the command
    // tree, every test above would start running real commands.
    const { spies } = programWith(vi.fn())
    for (const name of ['login', 'logout', 'whoami', 'get', 'validate']) {
      expect(spies.has(name)).toBe(true)
    }
  })
})

describe('a block stops the command', () => {
  it('propagates VersionGateBlocked out of parseAsync', async () => {
    const check = vi.fn().mockRejectedValue(new VersionGateBlocked('0.1.4', '0.2.0'))
    const { program } = programWith(check)
    await expect(parse(program, ['whoami'])).rejects.toBeInstanceOf(VersionGateBlocked)
  })

  it('does not run the underlying action when blocked', async () => {
    // The hook swallows ordinary errors, so a block that were not special-
    // cased would be swallowed too and the command would run anyway. This is
    // the test that catches that.
    const check = vi.fn().mockRejectedValue(new VersionGateBlocked('0.1.4', '0.2.0'))
    const { program, spies } = programWith(check)
    await parse(program, ['whoami']).catch(() => {})
    expect(spies.get('whoami')).not.toHaveBeenCalled()
  })
})

describe('a failed check never breaks a command', () => {
  it('swallows an unexpected rejection and still runs the action', async () => {
    const check = vi.fn().mockRejectedValue(new Error('checker exploded'))
    const { program, spies } = programWith(check)
    await expect(parse(program, ['whoami'])).resolves.toBeDefined()
    expect(spies.get('whoami')).toHaveBeenCalled()
  })

  it('swallows a synchronous throw too', async () => {
    const check = vi.fn(() => { throw new Error('sync boom') }) as unknown as (n: string) => Promise<void>
    const { program, spies } = programWith(check)
    await expect(parse(program, ['whoami'])).resolves.toBeDefined()
    expect(spies.get('whoami')).toHaveBeenCalled()
  })
})
