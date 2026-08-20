import { describe, expect, it } from 'vitest'
import { __internal, shouldUseSecureCookie } from './secure'

const { isLoopbackHost } = __internal

/** Build a request, optionally with an x-forwarded-proto header. */
function req(url: string, forwardedProto?: string): [Request, URL] {
  const headers: Record<string, string> = {}
  if (forwardedProto) headers['x-forwarded-proto'] = forwardedProto
  return [new Request(url, { headers }), new URL(url)]
}

describe('shouldUseSecureCookie()', () => {
  it('honours an explicit value over any inference', () => {
    expect(shouldUseSecureCookie(...req('http://localhost:5173/'), true)).toBe(
      true
    )
    expect(shouldUseSecureCookie(...req('https://example.com/'), false)).toBe(
      false
    )
  })

  it('drops Secure for plain http on loopback (local dev)', () => {
    expect(shouldUseSecureCookie(...req('http://localhost:5173/submit'))).toBe(
      false
    )
    expect(shouldUseSecureCookie(...req('http://127.0.0.1:3000/submit'))).toBe(
      false
    )
    expect(shouldUseSecureCookie(...req('http://[::1]:8787/submit'))).toBe(
      false
    )
  })

  it('keeps Secure for https, including on loopback', () => {
    expect(shouldUseSecureCookie(...req('https://localhost:5173/'))).toBe(true)
    expect(shouldUseSecureCookie(...req('https://example.com/'))).toBe(true)
  })

  it('keeps Secure for plain http to a non-loopback host', () => {
    // never silently downgrade a real deployment
    expect(shouldUseSecureCookie(...req('http://example.com/'))).toBe(true)
    expect(shouldUseSecureCookie(...req('http://10.0.0.5/'))).toBe(true)
  })

  it('trusts x-forwarded-proto over the request scheme', () => {
    // TLS-terminating proxy forwards http internally
    expect(shouldUseSecureCookie(...req('http://example.com/', 'https'))).toBe(
      true
    )
    // and a proxy chain lists the client protocol first
    expect(
      shouldUseSecureCookie(...req('http://example.com/', 'https, http'))
    ).toBe(true)
  })
})

describe('isLoopbackHost()', () => {
  it('recognises loopback names and addresses', () => {
    for (const h of [
      'localhost',
      'LOCALHOST',
      'app.localhost',
      '127.0.0.1',
      '127.1.2.3',
      '::1',
    ])
      expect(isLoopbackHost(h)).toBe(true)
  })

  it('rejects everything else', () => {
    for (const h of [
      'example.com',
      '10.0.0.5',
      'notlocalhost',
      'localhost.evil.com',
      '128.0.0.1',
    ])
      expect(isLoopbackHost(h)).toBe(false)
  })
})
