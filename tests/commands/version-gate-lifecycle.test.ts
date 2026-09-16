import { describe, it, expect } from 'vitest'
import { Command } from 'commander'

/**
 * The gate exempts --version, --help, a bare invocation, and logout.
 * Only logout needs an explicit check, because commander reaches a
 * preAction hook only for a command that HAS an action handler.
 *
 * These tests characterize COMMANDER, not our wiring, so they pass before
 * Task 6 changes anything. Their value is that a commander upgrade which
 * changed hook dispatch would fail here loudly, instead of silently turning
 * an exemption into a block. The wiring itself is tested separately.
 */
function buildProbe(seen: string[], exempt: Set<string>) {
  const program = new Command()
  program.exitOverride()
  program.configureOutput({ writeOut: () => {}, writeErr: () => {} })
  program.name('cloudsignal').version('0.1.4')

  program.hook('preAction', (_thisCommand, actionCommand) => {
    if (exempt.has(actionCommand.name())) return
    seen.push(actionCommand.name())
  })

  program.command('logout').action(() => {})
  program.command('whoami').action(() => {})
  const acl = program.command('acl')
  acl.command('get').action(() => {})
  return program
}

async function run(args: string[], exempt = new Set(['logout'])): Promise<string[]> {
  const seen: string[] = []
  const program = buildProbe(seen, exempt)
  try {
    await program.parseAsync(args, { from: 'user' })
  } catch {
    // exitOverride throws for --version, --help, and a missing command.
  }
  return seen
}

describe('which invocations reach a preAction hook', () => {
  it('--version does not', async () => {
    expect(await run(['--version'])).toEqual([])
  })

  it('--help does not', async () => {
    expect(await run(['--help'])).toEqual([])
  })

  it('a bare invocation does not', async () => {
    expect(await run([])).toEqual([])
  })

  it('a bare subcommand group does not', async () => {
    expect(await run(['acl'])).toEqual([])
  })

  it('logout does not, because it is explicitly exempt', async () => {
    expect(await run(['logout'])).toEqual([])
  })

  it('logout WOULD reach the hook without the explicit exemption', async () => {
    // Proves the exemption is load-bearing rather than incidental.
    expect(await run(['logout'], new Set())).toEqual(['logout'])
  })

  it('an ordinary command does', async () => {
    expect(await run(['whoami'])).toEqual(['whoami'])
  })

  it('a NESTED subcommand does, reporting the leaf name', async () => {
    expect(await run(['acl', 'get'])).toEqual(['get'])
  })
})

describe('commander awaits an async preAction hook', () => {
  it('runs the hook to completion before the action', async () => {
    const order: string[] = []
    const program = new Command()
    program.configureOutput({ writeOut: () => {}, writeErr: () => {} })
    program.hook('preAction', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      order.push('hook')
    })
    program.command('whoami').action(() => { order.push('action') })
    await program.parseAsync(['whoami'], { from: 'user' })
    expect(order).toEqual(['hook', 'action'])
  })

  it('a REJECTING hook prevents the action and rejects parseAsync', async () => {
    // This is what lets the block work by throwing instead of calling
    // process.exit, which could truncate piped stderr.
    const program = new Command()
    program.configureOutput({ writeOut: () => {}, writeErr: () => {} })
    let ran = false
    program.hook('preAction', async () => { throw new Error('blocked') })
    program.command('whoami').action(() => { ran = true })
    await expect(program.parseAsync(['whoami'], { from: 'user' })).rejects.toThrow('blocked')
    expect(ran).toBe(false)
  })
})
