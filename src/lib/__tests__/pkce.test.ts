import { describe, it, expect } from 'vitest'
import { generateCodeVerifier, generateCodeChallenge, generateState } from '../pkce.js'

describe('PKCE', () => {
  it('generateCodeVerifier returns 43-char base64url string', () => {
    const verifier = generateCodeVerifier()
    expect(verifier).toHaveLength(43)
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('generateCodeVerifier returns unique values', () => {
    const a = generateCodeVerifier()
    const b = generateCodeVerifier()
    expect(a).not.toBe(b)
  })

  it('generateCodeChallenge returns 43-char base64url string', () => {
    const verifier = generateCodeVerifier()
    const challenge = generateCodeChallenge(verifier)
    expect(challenge).toHaveLength(43)
    expect(challenge).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('generateCodeChallenge is deterministic for same verifier', () => {
    const verifier = generateCodeVerifier()
    const a = generateCodeChallenge(verifier)
    const b = generateCodeChallenge(verifier)
    expect(a).toBe(b)
  })

  it('generateCodeChallenge differs for different verifiers', () => {
    const a = generateCodeChallenge(generateCodeVerifier())
    const b = generateCodeChallenge(generateCodeVerifier())
    expect(a).not.toBe(b)
  })

  it('generateState returns 43-char base64url string', () => {
    const state = generateState()
    expect(state).toHaveLength(43)
    expect(state).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  // RFC 7636 test vector
  it('matches RFC 7636 Appendix B test vector', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
    const expected = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
    expect(generateCodeChallenge(verifier)).toBe(expected)
  })
})
