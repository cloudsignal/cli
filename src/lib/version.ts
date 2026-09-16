/**
 * Version parsing and ordering for the minimum-version gate.
 *
 * Spec: CLI version notice and minimum-version gate, section 5.5
 *
 * No `semver` dependency by design: this package publishes to npm with
 * `commander` as its only runtime dependency.
 *
 * The character classes are written `[0-9]` rather than `\d` deliberately.
 * The API serves values validated by the SAME grammar in Python, where `\d`
 * would also match Unicode decimal digits. A mismatch would let the server
 * serve a floor this parser rejects, silently discarding it.
 */

export interface ParsedVersion {
  major: number
  minor: number
  patch: number
  /** The prerelease identifier string without its leading `-`, or null. */
  prerelease: string | null
}

// 1 to 9 digits, no leading zeros. The upper bound keeps every component at
// or below 999999999, so Number conversion is exact and MAX_SAFE_INTEGER is
// unreachable.
const NUM = '(0|[1-9][0-9]{0,8})'
// Dot-separated, non-empty identifiers. Rejects `1.2.3-` and `1.2.3-.`.
const IDS = '[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*'

const STABLE_RE = new RegExp(`^${NUM}\\.${NUM}\\.${NUM}$`)
const FULL_RE = new RegExp(`^${NUM}\\.${NUM}\\.${NUM}(?:-(${IDS}))?(?:\\+${IDS})?$`)

function build(match: RegExpMatchArray, prerelease: string | null): ParsedVersion {
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  }
}

/**
 * Parse a stable `major.minor.patch` with no suffix. Used for values that
 * come FROM the server: a floor is always a stable release, which is what
 * lets compareVersions treat the prerelease branch as applying only to the
 * installed version.
 */
export function parseStable(input: string): ParsedVersion | null {
  if (typeof input !== 'string') return null
  const m = input.match(STABLE_RE)
  return m ? build(m, null) : null
}

/**
 * Parse a full version, allowing a prerelease and build metadata. Used for
 * the CLI's own installed version. Build metadata is parsed and discarded,
 * per SemVer.
 */
export function parseFull(input: string): ParsedVersion | null {
  if (typeof input !== 'string') return null
  const m = input.match(FULL_RE)
  return m ? build(m, m[4] ?? null) : null
}

/**
 * Total order on parsed versions.
 *
 * A prerelease sorts BELOW its own stable core, so `0.3.0-beta.1` does NOT
 * satisfy a `0.3.0` floor. The previous design stripped the suffix and got
 * this backwards, which was a wrong no-block on a security floor.
 *
 * Two prereleases of the same core compare equal; their identifiers are
 * never ordered against each other. That case is unreachable in practice,
 * because a server-supplied floor is always stable.
 */
export function compareVersions(a: ParsedVersion, b: ParsedVersion): -1 | 0 | 1 {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1

  const aPre = a.prerelease !== null
  const bPre = b.prerelease !== null
  if (aPre === bPre) return 0
  return aPre ? -1 : 1
}

/** `0.0.0` is the sentinel the endpoint serves when no floor is configured. */
export function isNoFloor(v: ParsedVersion): boolean {
  return v.major === 0 && v.minor === 0 && v.patch === 0
}
