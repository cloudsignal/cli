import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The CLI's own version, read from its package.json.
 *
 * This WALKS UPWARD rather than using a fixed `..`, and the reason is a bug
 * that was measured, not theorised. bin.ts could use `..` because it sits at
 * src/bin.ts, one level below the package root. This module sits at
 * src/lib/pkg.ts, so `..` resolves to `src/package.json`, which does not
 * exist. The fixed form would have worked only after bundling (dist/bin.js is
 * one level down again) and returned null in every source-level test.
 *
 * Matching on `name` matters too: the monorepo ROOT package.json has NO name
 * field, so walking up without checking could read the wrong manifest.
 */

const PACKAGE_NAME = '@cloudsignal/cli'
/** src/lib -> src -> package root is 2; 4 leaves room for dist/ and installs. */
const MAX_LEVELS = 4

let cached: string | null | undefined

/**
 * @param startDir test seam. When supplied the walk starts there and the
 * result is NOT cached, so a test can exercise the not-found path without
 * moving real files around.
 */
export function getInstalledVersion(startDir?: string): string | null {
  if (startDir === undefined && cached !== undefined) return cached

  let found: string | null = null
  let dir = startDir ?? dirname(fileURLToPath(import.meta.url))
  for (let level = 0; level < MAX_LEVELS; level++) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8')) as {
        name?: unknown
        version?: unknown
      }
      if (parsed.name === PACKAGE_NAME && typeof parsed.version === 'string') {
        found = parsed.version
        break
      }
    } catch {
      // Not here, or unreadable. Keep walking.
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  if (startDir === undefined) cached = found
  return found
}

/** Test seam: lets a test re-run resolution without reloading the module. */
export function __resetVersionCacheForTests(): void {
  cached = undefined
}

/**
 * Returns null rather than a fallback like "0.0.0" on purpose. "0.0.0" would
 * parse and compare below every floor, so a CLI that merely failed to read
 * its own package.json would refuse to run. Spec section 5.5: if our own
 * version is unparseable, no floor is enforced.
 */
export function userAgent(): string {
  return `cloudsignal-cli/${getInstalledVersion() ?? 'unknown'}`
}
