import { describe, expect, it } from 'vitest'
import { shouldUseSecureCookie } from './secure'

/** Build the (request, url) pair for a URL, optionally behind a proxy header. */
function at(url: string, forwardedProto?: string): [Request, URL] {
  const headers: Record<string, string> = {}
  if (forwardedProto) headers['x-forwarded-proto'] = forwardedProto
  return [new Request(url, { headers }), new URL(url)]
}

describe('shouldUseSecureCookie()', () => {
  it('honours an explicit value over anything inferred', () => {
    expect(
      shouldUseSecureCookie(...at('http://localhost:5173/'), { explicit: true })
    ).toBe(true)
    expect(
      shouldUseSecureCookie(...at('https://example.com/'), { explicit: false })
    ).toBe(false)
  })

  it('drops Secure over plain http, so local dev works unconfigured', () => {
    expect(shouldUseSecureCookie(...at('http://localhost:5173/'), {})).toBe(
      false
    )
    expect(shouldUseSecureCookie(...at('http://127.0.0.1:8787/'), {})).toBe(
      false
    )
  })

  it('sets Secure over https', () => {
    expect(shouldUseSecureCookie(...at('https://example.com/'), {})).toBe(true)
  })

  it('trusts x-forwarded-proto from a TLS-terminating proxy', () => {
    expect(
      shouldUseSecureCookie(...at('http://example.com/', 'https'), {})
    ).toBe(true)
    // a proxy chain lists the original client protocol first
    expect(
      shouldUseSecureCookie(...at('http://example.com/', 'https, http'), {})
    ).toBe(true)
  })

  it('treats a configured baseUrl as authoritative', () => {
    // the case x-forwarded-proto alone would get wrong: proxy terminates TLS
    // but forwards plain http without saying so
    expect(
      shouldUseSecureCookie(...at('http://internal:8080/'), {
        baseUrl: 'https://ysws.hackclub.com',
      })
    ).toBe(true)
    // and an http baseUrl keeps it off even if the request looks https
    expect(
      shouldUseSecureCookie(...at('https://example.com/'), {
        baseUrl: 'http://localhost:5173',
      })
    ).toBe(false)
  })
})
