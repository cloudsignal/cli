import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, execFileSync } from 'node:child_process'

const PKG_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const BIN = path.join(PKG_ROOT, 'dist', 'bin.js')

let server: http.Server
let baseUrl: string
let policy: Record<string, unknown>

beforeAll(async () => {
  execFileSync('npm', ['run', 'build'], { cwd: PKG_ROOT, stdio: 'ignore' })
  server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(policy))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address() as { port: number }
  baseUrl = `http://127.0.0.1:${addr.port}`
}, 180_000)

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

interface CliResult {
  status: number | null
  stdout: string
  stderr: string
}

/**
 * ASYNC spawn, deliberately not spawnSync.
 *
 * The policy server above runs on this process's event loop. spawnSync blocks
 * that loop until the child exits, so the server could never answer the
 * child's request: the CLI would time out after 2s, fail open, and run the
 * command. Every assertion here would then be testing the fail-open path
 * while claiming to test the block.
 *
 * The temp home is removed only after 'close', so the child still has it for
 * its whole lifetime.
 */
function runCli(args: string[]): Promise<CliResult> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cli-bin-'))
  return new Promise<CliResult>((resolve, reject) => {
    const child = spawn('node', [BIN, ...args], {
      env: {
        ...process.env,
        CLOUDSIGNAL_HOME: home,
        CLOUDSIGNAL_API_URL: baseUrl,
        // Neutralized explicitly: a developer with either of these exported
        // in their own shell would otherwise turn this suite red, because the
        // spread above inherits the very switches the gate reads.
        CLOUDSIGNAL_SKIP_VERSION_CHECK: '',
        CLOUDSIGNAL_DEBUG: '',
      },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf-8')
    child.stderr.setEncoding('utf-8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.on('error', (err) => {
      fs.rmSync(home, { recursive: true, force: true })
      reject(err)
    })
    child.on('close', (status) => {
      fs.rmSync(home, { recursive: true, force: true })
      resolve({ status, stdout, stderr })
    })
  })
}

describe('a blocking floor, driven through the real entrypoint', () => {
  it('exits 1, prints the refusal exactly once, and does not run the command', async () => {
    policy = {
      min_version: '999.0.0',
      latest_version: '999.0.0',
      message: 'Upgrade required for this test.',
    }
    const r = await runCli(['whoami'])

    expect(r.status).toBe(1)

    const occurrences = r.stderr.split('This version of the CloudSignal CLI is no longer supported.').length - 1
    expect(occurrences).toBe(1)
    expect(r.stderr).toContain('999.0.0 or newer')
    expect(r.stderr).toContain('Upgrade required for this test.')
    expect(r.stderr).toContain('npm install -g @cloudsignal/cli@latest')

    // The sentinel must NOT be reported a second time as a generic error.
    expect(r.stderr).not.toContain('Error: CLI ')

    // whoami never ran, so none of its output appears.
    expect(r.stdout).toBe('')
  }, 180_000)

  it('does not block logout, so a blocked user can still clear credentials', async () => {
    policy = { min_version: '999.0.0', latest_version: '999.0.0' }
    const r = await runCli(['logout'])
    expect(r.status).toBe(0)
    expect(r.stderr).not.toContain('no longer supported')
  }, 60_000)

  it('does not block --version', async () => {
    policy = { min_version: '999.0.0', latest_version: '999.0.0' }
    const r = await runCli(['--version'])
    expect(r.status).toBe(0)
    expect(r.stderr).not.toContain('no longer supported')
  }, 60_000)

  it('a no-floor policy lets the command run normally', async () => {
    policy = { min_version: '0.0.0' }
    const r = await runCli(['whoami'])
    // whoami fails with "not logged in", which is the ORDINARY path, not a
    // version-gate refusal.
    expect(r.stderr).not.toContain('no longer supported')
  }, 60_000)
})

describe('the built artifact resolves its own version', () => {
  it('--version prints the package version', async () => {
    // Deferred here from Task 2: only now does bin.ts use pkg.ts, so this
    // actually exercises the upward walk from the BUNDLED location.
    const declared = (
      JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf-8')) as { version: string }
    ).version
    policy = { min_version: '0.0.0' }
    const r = await runCli(['--version'])
    expect(r.stdout.trim()).toBe(declared)
  }, 60_000)
})
