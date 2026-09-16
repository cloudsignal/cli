import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getInstalledVersion, userAgent } from '../../src/lib/pkg.js'
import { parseFull } from '../../src/lib/version.js'

// fileURLToPath rather than __dirname. __dirname does happen to work under
// vitest (Vite provides the CJS interop globals, verified in this worktree),
// but this form is correct in both ESM and the transform, so it never becomes
// a question.
const PKG_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function declaredVersion(): string {
  const raw = fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf-8')
  return (JSON.parse(raw) as { version: string }).version
}

describe('getInstalledVersion', () => {
  it('resolves the version when running from SOURCE, at src/lib depth', () => {
    // The regression this guards: a fixed `..` from src/lib points at
    // src/package.json, which does not exist, so it returned null in every
    // source-level test and worked only after bundling.
    const v = getInstalledVersion()
    expect(v).not.toBeNull()
    expect(parseFull(v!)).not.toBeNull()
  })

  it('matches the version in the real package.json', () => {
    expect(getInstalledVersion()).toBe(declaredVersion())
  })

  it('does not pick up the monorepo root package.json', () => {
    // The root manifest has no `name`, which is why resolution matches on it.
    const rootPkg = path.join(PKG_ROOT, '..', 'package.json')
    if (fs.existsSync(rootPkg)) {
      const root = JSON.parse(fs.readFileSync(rootPkg, 'utf-8')) as { version?: string }
      if (root.version && root.version !== declaredVersion()) {
        expect(getInstalledVersion()).not.toBe(root.version)
      }
    }
    expect(getInstalledVersion()).toBe(declaredVersion())
  })
})

describe('userAgent', () => {
  it('is the cloudsignal-cli/<version> form the API telemetry parses', () => {
    expect(userAgent()).toMatch(/^cloudsignal-cli\/\S+$/)
    expect(userAgent()).toBe(`cloudsignal-cli/${getInstalledVersion()}`)
  })

  it('never reports 0.0.0, which would compare BELOW every floor', () => {
    // getInstalledVersion returns null on failure and userAgent interpolates
    // 'unknown'. A 0.0.0 fallback would make an unreadable manifest look like
    // an ancient CLI and block it.
    expect(userAgent()).not.toContain('0.0.0')
  })
})

describe('the not-found path', () => {
  it('returns null when no matching package.json is above the start directory', () => {
    // Uses the startDir seam rather than moving real files. This is the path
    // that must NOT fall back to something like "0.0.0", which would compare
    // below every floor and block a CLI that merely failed to read its own
    // manifest.
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cli-nopkg-'))
    try {
      expect(getInstalledVersion(empty)).toBeNull()
    } finally {
      fs.rmSync(empty, { recursive: true, force: true })
    }
  })

  it('does not match a package.json with a different name', () => {
    // The monorepo root manifest has no `name`; a nameless match would read
    // the wrong file.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cli-othername-'))
    try {
      fs.writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({ name: 'something-else', version: '9.9.9' }),
      )
      expect(getInstalledVersion(dir)).toBeNull()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

// The BUILT artifact is verified in Task 6, not here. At this point bin.ts
// still uses its own inline package reader, so `dist/bin.js --version` would
// not exercise this module at all and the assertion would be vacuous.
