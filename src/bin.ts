import { getApiUrl } from './lib/config.js'
import { getInstalledVersion, userAgent } from './lib/pkg.js'
import { performVersionCheck, VersionGateBlocked } from './lib/version-check.js'
import { buildProgram } from './program.js'

/**
 * The 2 second timeout and the absence of credentials are both deliberate:
 * this can run before any command and must never be the reason a command is
 * slow or fails. `base` arrives already normalized, so a configured URL with
 * a trailing slash cannot produce `//v2/cli/version`.
 */
async function fetchVersionPolicy(base: string): Promise<unknown> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 2_000)
  try {
    const response = await fetch(`${base}/v2/cli/version`, {
      headers: { 'User-Agent': userAgent() },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json()
  } finally {
    clearTimeout(timeout)
  }
}

const program = buildProgram(async (commandName) => {
  await performVersionCheck({
    installedVersion: getInstalledVersion(),
    apiUrl: getApiUrl(),
    commandName,
    now: () => Math.floor(Date.now() / 1000),
    fetchPolicy: fetchVersionPolicy,
    writeErr: (text) => process.stderr.write(text),
    isTty: Boolean(process.stderr.isTTY),
    skipCheck: process.env.CLOUDSIGNAL_SKIP_VERSION_CHECK === '1',
    debug: process.env.CLOUDSIGNAL_DEBUG === '1',
  })
})

// parseAsync, not parse: the preAction hook does asynchronous work. parse()
// sequences the promise chain correctly but never awaits its tail, so a
// rejection would surface as an unhandled rejection.
try {
  await program.parseAsync()
} catch (err) {
  if (err instanceof VersionGateBlocked) {
    // The refusal text is already written. process.exitCode rather than
    // process.exit() so Node flushes stderr before exiting: an immediate
    // exit can truncate a piped stderr, which is exactly the non-TTY case
    // the block promises to support.
    process.exitCode = 1
  } else {
    // Same guard as refresh(): a non-Error rejection would make
    // `(err as Error).message` throw here, at top level, turning a clean
    // error message into an unhandled crash.
    const detail = err instanceof Error ? err.message : String(err)
    console.error(`Error: ${detail}`)
    process.exitCode = 1
  }
}
