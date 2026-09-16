import {
  parseStable,
  parseFull,
  compareVersions,
  isNoFloor,
  type ParsedVersion,
} from './version.js'
import {
  normalizeApiBase,
  readPolicy,
  writePolicy,
  readNotice,
  writeNotice,
  type CachedPolicy,
} from './version-cache.js'

/**
 * The version notice and the minimum-version gate.
 *
 * Spec: CLI version notice and minimum-version gate, section 5.2
 *
 * The governing rule, which every branch here obeys:
 *
 *   A failure never creates or raises a floor. With no valid cached
 *   blocking floor, fail open; with one, fail closed.
 *
 * Every dependency is injected so each branch is testable without a
 * network, a clock, or a terminal.
 */

/** 24 hours. */
const TTL_SECONDS = 24 * 60 * 60
const UPGRADE_COMMAND = 'npm install -g @cloudsignal/cli@latest'

// Full ESC sequences first (CSI, OSC, then any other Fe escape), so that
// stripping the lone ESC afterwards does not leave `[31m` behind as text.
//
// The OSC branch stops at BEL *or* ESC and accepts either terminator, BEL or
// ST (ESC backslash). An earlier version only knew BEL, so a standards-
// compliant `ESC ] 0;title ESC \\` was treated as unterminated and swallowed
// every character after it.
const ANSI_RE = /\u001B(?:\[[0-9;?]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)?|[@-_])/g
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/g
const MESSAGE_MAX = 200

export interface VersionPolicy {
  min_version: string
  latest_version: string | null
  message: string | null
}

/**
 * Thrown when the installed version is below the enforced floor.
 *
 * A thrown sentinel rather than calling process.exit() directly, for two
 * reasons found in review:
 *
 * 1. If writing the refusal text failed, an exit-inside-refuse never ran, the
 *    caller's catch-all swallowed the error, and commander went on to run the
 *    command. The block has to be independent of whether its output landed.
 * 2. process.exit() immediately after writing to stderr can truncate the
 *    message when stderr is a pipe, which is exactly the non-TTY case the
 *    block promises to support. Rejecting lets commander abandon the action,
 *    and the entrypoint sets process.exitCode so Node flushes and then exits.
 */
export class VersionGateBlocked extends Error {
  readonly name = 'VersionGateBlocked'
  constructor(
    readonly installedVersion: string,
    readonly requiredVersion: string,
  ) {
    super(`CLI ${installedVersion} is below the required minimum ${requiredVersion}`)
  }
}

export interface CheckDeps {
  /** null when our own package.json could not be found or parsed. */
  installedVersion: string | null
  /** Raw configured API URL; normalized internally for both cache and request. */
  apiUrl: string
  /** The leaf command being run, used for the `login` always-refresh rule. */
  commandName: string
  now: () => number
  /**
   * Resolves to a parsed JSON body, or rejects. Receives the NORMALIZED base,
   * so a configured URL with a trailing slash cannot produce `//v2/cli/version`.
   */
  fetchPolicy: (base: string) => Promise<unknown>
  writeErr: (text: string) => void
  isTty: boolean
  skipCheck: boolean
  debug: boolean
}

/**
 * Write to stderr, swallowing any writer failure.
 *
 * EVERY output path goes through this, and the boolean return is what lets
 * the notice path record state only when its text actually reached the user.
 * A throwing writer (EPIPE on a closed pipe is the realistic case) must never
 * alter a decision. The bug this closes: `refresh`'s debug diagnostic called
 * the writer directly, so with a cached blocking floor, a failed repair
 * fetch, and debug enabled, the diagnostic's own throw escaped `refresh`,
 * skipped re-enforcement entirely, was swallowed by the hook as an ordinary
 * error, and the blocked command ran.
 */
function safeWrite(deps: CheckDeps, text: string): boolean {
  try {
    deps.writeErr(text)
    return true
  } catch {
    // Output is best-effort. Decisions are not.
    return false
  }
}

/**
 * The `message` field is server-supplied, so it is stripped of ANSI escapes
 * and control characters and truncated. A version endpoint must not be able
 * to repaint someone's terminal.
 */
export function sanitizeMessage(raw: string): string {
  return raw.replace(ANSI_RE, '').replace(CONTROL_RE, '').slice(0, MESSAGE_MAX)
}

/**
 * Validate a response body into a policy, or null if it cannot be trusted.
 *
 * The required-field contract is conditional: `min_version` alone is enough
 * only when it is `0.0.0`. A nonzero floor additionally requires a valid
 * stable `latest_version` at or above it.
 *
 * The API already enforces that, and this re-checks it anyway: a route
 * regression or a non-conforming self-hosted API could otherwise serve a
 * bare nonzero floor and we would apply it.
 */
export function validatePolicyResponse(body: unknown): VersionPolicy | null {
  if (typeof body !== 'object' || body === null) return null
  const raw = body as Record<string, unknown>

  if (typeof raw.min_version !== 'string') return null
  const minimum = parseStable(raw.min_version)
  if (!minimum) return null

  let latest: ParsedVersion | null = null
  let latestString: string | null = null
  if (typeof raw.latest_version === 'string') {
    latest = parseStable(raw.latest_version)
    if (latest) latestString = raw.latest_version
  }

  if (!isNoFloor(minimum)) {
    if (!latest || compareVersions(latest, minimum) < 0) return null
  }

  return {
    min_version: raw.min_version,
    latest_version: latestString,
    message: typeof raw.message === 'string' ? sanitizeMessage(raw.message) : null,
  }
}

function wouldBlock(installed: ParsedVersion | null, policy: VersionPolicy | null): string | null {
  if (!installed || !policy) return null
  const minimum = parseStable(policy.min_version)
  if (!minimum || isNoFloor(minimum)) return null
  return compareVersions(installed, minimum) < 0 ? policy.min_version : null
}

/**
 * Re-validate a cached policy through the SAME conditional contract used for
 * a fresh response, returning null if it no longer holds.
 *
 * readPolicy only checks structure: it accepts any string `min_version` and
 * coerces bad optional fields to null. So a hand-edited, truncated, or
 * older-format cache could hold `min_version: "9.9.9"` with no
 * `latest_version`, or a minimum above the latest, and would have blocked a
 * correctly-versioned CLI whenever repair failed. A cached `message` also
 * needs re-sanitizing, since nothing guarantees the bytes on disk came from
 * our own sanitizer.
 */
function toPolicy(cached: CachedPolicy): VersionPolicy | null {
  return validatePolicyResponse({
    min_version: cached.min_version,
    latest_version: cached.latest_version ?? undefined,
    message: cached.message ?? undefined,
  })
}

function refuse(
  deps: CheckDeps,
  installedText: string,
  required: string,
  message: string | null,
): never {
  const lines = [
    '',
    'This version of the CloudSignal CLI is no longer supported.',
    '',
    `  Installed:  ${installedText}`,
    `  Required:   ${required} or newer`,
    '',
  ]
  if (message) lines.push(message, '')
  lines.push('Upgrade with:', `  ${UPGRADE_COMMAND}`, '')

  // The block must not depend on its own output succeeding.
  safeWrite(deps, lines.join('\n'))
  throw new VersionGateBlocked(installedText, required)
}

function maybeNotice(deps: CheckDeps, cacheKey: string, installed: ParsedVersion | null, policy: VersionPolicy | null): void {
  if (deps.skipCheck || !deps.isTty || !policy || !installed) return
  if (!policy.latest_version) return

  const latest = parseStable(policy.latest_version)
  if (!latest || compareVersions(installed, latest) >= 0) return

  const now = deps.now()
  const shown = readNotice(cacheKey, now)
  // A different advertised version always re-notices: a bare timestamp
  // would withhold a brand new release for up to a full TTL.
  if (shown && shown.notice_shown_for === policy.latest_version && now - shown.notice_shown_at < TTL_SECONDS) {
    return
  }

  const written = safeWrite(
    deps,
    `\nA newer version of the CloudSignal CLI is available: ${policy.latest_version}\n` +
      `Upgrade with:\n  ${UPGRADE_COMMAND}\n\n`,
  )
  // Recorded only if it was actually written. If the write failed the notice
  // repeats next time, which is the right trade against failing the command.
  if (written) {
    writeNotice(cacheKey, { notice_shown_at: now, notice_shown_for: policy.latest_version })
  }
}

async function refresh(deps: CheckDeps, cacheKey: string): Promise<VersionPolicy | null> {
  // Stamped BEFORE the request, not after it. Stamping on completion defeated
  // writePolicy's newer-wins guard: a request that started first but returned
  // slowly would carry the LATER timestamp and overwrite a fresher policy
  // written by a request that started after it.
  const startedAt = deps.now()
  try {
    const policy = validatePolicyResponse(await deps.fetchPolicy(cacheKey))
    if (!policy) {
      if (deps.debug) safeWrite(deps, '[cloudsignal] version check: unusable response body\n')
      return null
    }
    // fetched_at advances only for a valid response, so a malformed one
    // cannot extend the TTL and suppress the next real attempt.
    writePolicy(cacheKey, { ...policy, fetched_at: startedAt })
    return policy
  } catch (err) {
    if (deps.debug) {
      // `err instanceof Error ? ... : String(err)`, never `(err as Error).message`.
      // fetchPolicy is typed to reject with anything, and a rejection of
      // `null` would make that property access throw INSIDE the catch,
      // escaping refresh before it could return null. With a cached blocking
      // floor that meant re-enforcement never ran and the hook swallowed the
      // TypeError as an ordinary failure, running the blocked command.
      const detail = err instanceof Error ? err.message : String(err)
      safeWrite(deps, `[cloudsignal] version check failed: ${detail}\n`)
    }
    return null
  }
}

export async function performVersionCheck(deps: CheckDeps): Promise<void> {
  const cacheKey = normalizeApiBase(deps.apiUrl)
  if (!cacheKey) {
    // Section 5.2 promises debug prints the reason a check failed, and a
    // misconfigured CLOUDSIGNAL_API_URL is the reason support would most
    // want spelled out. safeWrite is declared below but hoists.
    if (deps.debug) safeWrite(deps, '[cloudsignal] version check failed: unusable API URL\n')
    return
  }

  // An unparseable own version means no floor. Refusing to run because we
  // could not parse our own version number would be self-inflicted.
  const installed = deps.installedVersion ? parseFull(deps.installedVersion) : null

  const now = deps.now()
  const cachedRaw = readPolicy(cacheKey, now)
  // A structurally readable cache entry that fails the policy contract is
  // treated as ABSENT, including for the refresh cadence below, so a corrupt
  // entry triggers a refresh rather than being trusted or silently kept.
  const cachedPolicy = cachedRaw ? toPolicy(cachedRaw) : null
  const cachedUsable = cachedRaw !== null && cachedPolicy !== null
  let policy = cachedPolicy

  if (wouldBlock(installed, policy)) {
    // Refresh BEFORE blocking, regardless of TTL and regardless of
    // skipCheck. Blocking straight from cache would make a server-side
    // mistake unrecoverable: a cached 999.0.0 would exit before ever
    // fetching the correction. The cost falls only on invocations that are
    // refusing anyway.
    const fetched = await refresh(deps, cacheKey)
    if (fetched) policy = fetched

    const required = wouldBlock(installed, policy)
    if (required) {
      refuse(deps, deps.installedVersion ?? 'unknown', required, policy?.message ?? null)
    }
    // Repaired. The refresh succeeded, so a notice may legitimately follow.
    maybeNotice(deps, cacheKey, installed, policy)
    return
  }

  const stale = !cachedUsable || now - cachedRaw!.fetched_at >= TTL_SECONDS
  const due = stale || deps.commandName === 'login'
  let refreshFailed = false

  if (due && !deps.skipCheck) {
    const fetched = await refresh(deps, cacheKey)
    if (fetched) {
      policy = fetched
    } else {
      refreshFailed = true
    }

    // Re-enforce on fresh data, so a floor raised today takes effect on the
    // invocation that refreshes it rather than the one after.
    const required = wouldBlock(installed, policy)
    if (required) {
      refuse(deps, deps.installedVersion ?? 'unknown', required, policy?.message ?? null)
    }
  }

  // A failed endpoint check prints nothing at all, notice included. Without
  // this, a stale cached latest_version would still be advertised on an
  // invocation whose refresh 404'd or timed out.
  if (refreshFailed) return

  maybeNotice(deps, cacheKey, installed, policy)
}
