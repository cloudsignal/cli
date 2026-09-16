import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { getConfigDir } from './config.js'

/**
 * Cached version policy, one pair of files per API base.
 *
 * Spec: CLI version notice and minimum-version gate, section 5.2
 *
 * Two design points that are easy to "simplify" back into bugs:
 *
 * 1. One file per API base, not one shared map. getApiUrl() is
 *    configurable, so one install legitimately talks to production,
 *    staging, and self-hosted APIs; a shared blob let a production floor
 *    block a staging command. A shared map also loses updates: two
 *    processes load it, change different entries, and the later rename
 *    erases the earlier entry. Atomic rename prevents a torn read, not a
 *    stale whole-file overwrite.
 *
 * 2. Policy and notice state are SEPARATE files. They have different
 *    writers: policy is written only by a refresh, notice only by the
 *    notice path. Combined, a notice write from an older snapshot could
 *    restore a floor a refresh had just lowered.
 */

const SCHEMA = 1
const MAX_FILES = 10
/** A timestamp further ahead than this is a skewed or edited clock. */
const MAX_FUTURE_SECONDS = 24 * 60 * 60

export interface CachedPolicy {
  min_version: string
  latest_version: string | null
  message: string | null
  fetched_at: number
}

export interface CachedNotice {
  notice_shown_at: number
  notice_shown_for: string
}

/**
 * Normalize an API base URL into a cache key.
 *
 * The pathname is PRESERVED: ApiClient concatenates request paths onto the
 * whole configured base, so `https://host/prod` and `https://host/staging`
 * are genuinely different APIs and must not share a policy.
 */
export function normalizeApiBase(raw: string): string | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    // URL already lowercases the host and drops a default port.
    const pathname = u.pathname.replace(/\/+$/, '')
    return `${u.protocol}//${u.host}${pathname}`
  } catch {
    return null
  }
}

function cacheDir(): string {
  return path.join(getConfigDir(), 'version-cache')
}

function cacheFile(cacheKey: string, kind: 'policy' | 'notice'): string {
  const hash = createHash('sha256').update(cacheKey).digest('hex').slice(0, 16)
  return path.join(cacheDir(), `${hash}.${kind}.json`)
}

function validTimestamp(value: unknown, now: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value > now + MAX_FUTURE_SECONDS) return null
  return value
}

function readJson(file: string, cacheKey: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>
    if (parsed.schema !== SCHEMA) return null
    // Guards against a hash collision or a hand-copied file cross-wiring
    // two environments.
    if (parsed.cache_key !== cacheKey) return null
    return parsed
  } catch {
    return null
  }
}

function writeJsonAtomic(file: string, data: unknown): void {
  let tmp: string | null = null
  try {
    const dir = path.dirname(file)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    tmp = path.join(dir, `.tmp-${process.pid}-${randomUUID()}`)
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 })
    fs.renameSync(tmp, file)
    tmp = null
  } catch {
    // A read-only or unwritable home must never break the CLI.
  } finally {
    if (tmp !== null) {
      try {
        fs.unlinkSync(tmp)
      } catch {
        // nothing further to do
      }
    }
  }
}

export function readPolicy(cacheKey: string, now: number): CachedPolicy | null {
  const raw = readJson(cacheFile(cacheKey, 'policy'), cacheKey)
  if (!raw) return null

  const fetchedAt = validTimestamp(raw.fetched_at, now)
  if (fetchedAt === null) return null
  if (typeof raw.min_version !== 'string') return null

  return {
    min_version: raw.min_version,
    latest_version: typeof raw.latest_version === 'string' ? raw.latest_version : null,
    message: typeof raw.message === 'string' ? raw.message : null,
    fetched_at: fetchedAt,
  }
}

export function writePolicy(cacheKey: string, policy: CachedPolicy): void {
  // Best-effort guard, not a lock: an unusually slow response must not
  // install itself over a fresher one. The check-then-rename window is real
  // but tiny, and the worst case is one stale TTL. A lock file here would
  // need stale-lock recovery and could wedge a shared home directory, which
  // is a worse failure.
  //
  // `policy.fetched_at` is passed as `now`, NOT `policy.fetched_at +
  // MAX_FUTURE_SECONDS`. The latter widened validTimestamp's window to 48
  // hours, so an existing entry 25 to 48 hours in the future, which an
  // ordinary read rejects, could block a legitimate refresh from replacing
  // it and later start enforcing its stale floor once real time caught up.
  const existing = readPolicy(cacheKey, policy.fetched_at)
  if (existing && existing.fetched_at > policy.fetched_at) return

  writeJsonAtomic(cacheFile(cacheKey, 'policy'), {
    schema: SCHEMA,
    cache_key: cacheKey,
    ...policy,
  })
  // `policy.fetched_at` is this module's only clock, and prune() needs one to
  // tell a usable timestamp from a skewed one. It is the same `now` the
  // freshness guard above uses, for the same reason.
  prune(policy.fetched_at)
}

export function readNotice(cacheKey: string, now: number): CachedNotice | null {
  const raw = readJson(cacheFile(cacheKey, 'notice'), cacheKey)
  if (!raw) return null

  const shownAt = validTimestamp(raw.notice_shown_at, now)
  if (shownAt === null) return null
  if (typeof raw.notice_shown_for !== 'string') return null

  return { notice_shown_at: shownAt, notice_shown_for: raw.notice_shown_for }
}

export function writeNotice(cacheKey: string, notice: CachedNotice): void {
  writeJsonAtomic(cacheFile(cacheKey, 'notice'), {
    schema: SCHEMA,
    cache_key: cacheKey,
    ...notice,
  })
}

/**
 * Keep at most MAX_FILES policy files, dropping the oldest `fetched_at`
 * first and removing each one's notice sidecar alongside it.
 *
 * This is oldest-fetched, deliberately NOT least-recently-used: routine
 * reads do not touch `fetched_at`, so calling it LRU would be wrong, and
 * nothing needs a `last_used_at`.
 *
 * A timestamp readPolicy would REJECT is unusable, not merely old, and sorts
 * oldest so it is evicted first. Ranking it by its raw value instead let ten
 * files written under a far-ahead clock outrank every real entry, so each
 * freshly fetched policy was the oldest and was deleted the moment it landed.
 * The current invocation still had its response, but every later offline
 * invocation then had no cached floor and failed open, which is exactly the
 * enforcement the cache exists to provide.
 */
function prune(now: number): void {
  try {
    const dir = cacheDir()
    const entries = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.policy.json'))
      .map((name) => {
        // null means unusable: unreadable, or a timestamp no read would accept.
        let fetchedAt: number | null = null
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf-8')) as {
            fetched_at?: unknown
          }
          fetchedAt = validTimestamp(parsed.fetched_at, now)
        } catch {
          // An unreadable file sorts oldest and is evicted first.
        }
        return { name, fetchedAt }
      })

    if (entries.length <= MAX_FILES) return

    entries.sort((a, b) => {
      if (a.fetchedAt === null) return b.fetchedAt === null ? 0 : -1
      if (b.fetchedAt === null) return 1
      return a.fetchedAt - b.fetchedAt
    })
    for (const entry of entries.slice(0, entries.length - MAX_FILES)) {
      const hash = entry.name.replace(/\.policy\.json$/, '')
      for (const file of [`${hash}.policy.json`, `${hash}.notice.json`]) {
        try {
          fs.unlinkSync(path.join(dir, file))
        } catch {
          // Already gone, or not writable. Either is fine.
        }
      }
    }
  } catch {
    // Pruning is housekeeping; never let it surface.
  }
}
