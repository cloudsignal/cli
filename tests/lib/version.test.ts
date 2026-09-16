import { describe, it, expect } from 'vitest'
import { parseStable, parseFull, compareVersions, isNoFloor } from '../../src/lib/version.js'

describe('parseStable', () => {
  it.each([
    ['0.0.0', { major: 0, minor: 0, patch: 0 }],
    ['0.2.5', { major: 0, minor: 2, patch: 5 }],
    ['1.0.0', { major: 1, minor: 0, patch: 0 }],
    ['999999999.0.0', { major: 999999999, minor: 0, patch: 0 }],
  ])('parses %s', (input, expected) => {
    expect(parseStable(input)).toEqual({ ...expected, prerelease: null })
  })

  it.each([
    ['1000000000.0.0', 'ten-digit component'],
    ['01.2.3', 'leading zero'],
    ['١.٢.٣', 'Arabic-Indic digits'],
    ['1.2.3-beta.1', 'prerelease is not stable'],
    ['1.2.3+build.5', 'build metadata is not stable'],
    [' 1.2.3', 'leading whitespace'],
    ['1.2.3 ', 'trailing whitespace'],
    ['1.2', 'too few components'],
    ['1.2.3.4', 'too many components'],
    ['v1.2.3', 'v prefix'],
    ['', 'empty'],
  ])('rejects %s (%s)', (input) => {
    expect(parseStable(input)).toBeNull()
  })
})

describe('parseFull', () => {
  it('parses a prerelease and keeps the identifier', () => {
    expect(parseFull('0.3.0-beta.1')).toEqual({
      major: 0, minor: 3, patch: 0, prerelease: 'beta.1',
    })
  })

  it('parses build metadata and ignores it', () => {
    expect(parseFull('1.2.3+build.5')).toEqual({
      major: 1, minor: 2, patch: 3, prerelease: null,
    })
  })

  it('parses a prerelease with build metadata', () => {
    expect(parseFull('1.2.3-rc.1+build.5')).toEqual({
      major: 1, minor: 2, patch: 3, prerelease: 'rc.1',
    })
  })

  it.each([
    ['1.2.3-', 'empty prerelease'],
    ['1.2.3-.', 'prerelease with an empty identifier'],
    ['1.2.3-beta..1', 'prerelease with an empty middle identifier'],
    ['1.2.3+', 'empty build metadata'],
    ['1000000000.0.0', 'ten-digit component'],
    ['01.2.3', 'leading zero'],
  ])('rejects %s (%s)', (input) => {
    expect(parseFull(input)).toBeNull()
  })
})

describe('compareVersions', () => {
  function cmp(a: string, b: string): number {
    const pa = parseFull(a), pb = parseFull(b)
    if (!pa || !pb) throw new Error(`unparseable test input: ${a} / ${b}`)
    return compareVersions(pa, pb)
  }

  it('orders numerically, not lexicographically', () => {
    expect(cmp('0.10.0', '0.9.0')).toBe(1)
    expect(cmp('0.9.0', '0.10.0')).toBe(-1)
  })

  it('treats equal versions as equal', () => {
    expect(cmp('1.2.3', '1.2.3')).toBe(0)
  })

  it.each([
    ['2.0.0', '1.9.9'],
    ['1.3.0', '1.2.9'],
    ['1.2.4', '1.2.3'],
  ])('%s is greater than %s', (a, b) => {
    expect(cmp(a, b)).toBe(1)
    expect(cmp(b, a)).toBe(-1)
  })

  it('sorts a prerelease BELOW its own stable core', () => {
    expect(cmp('0.3.0-beta.1', '0.3.0')).toBe(-1)
    expect(cmp('0.3.0', '0.3.0-beta.1')).toBe(1)
  })

  it('sorts a higher prerelease above a lower stable', () => {
    expect(cmp('0.3.1-beta.1', '0.3.0')).toBe(1)
  })

  it('treats two prereleases of the same core as equal', () => {
    expect(cmp('0.3.0-beta.1', '0.3.0-alpha.9')).toBe(0)
  })
})

describe('isNoFloor', () => {
  it('is true only for 0.0.0', () => {
    expect(isNoFloor(parseStable('0.0.0')!)).toBe(true)
    expect(isNoFloor(parseStable('0.0.1')!)).toBe(false)
    expect(isNoFloor(parseStable('0.1.0')!)).toBe(false)
  })
})
