/**
 * Whether the session cookie should carry the `Secure` attribute.
 *
 * Browsers silently drop a `Secure` cookie sent over plain http, which breaks
 * the flow on `http://localhost` during development. Rather than make every
 * host pass `session: { secure: false }`, Ferry infers it from the request.
 *
 * The rule is deliberately asymmetric: `Secure` is only dropped for plain-http
 * requests to a *loopback* host. Any other host stays `Secure`, so a proxy that
 * forwards over http (or a missing `x-forwarded-proto`) can never silently
 * downgrade a real deployment — the worst case there is a cookie the browser
 * rejects, which is loud, rather than one sent in the clear, which is not.
 */
export function shouldUseSecureCookie(
  request: Request,
  url: URL,
  explicit?: boolean
): boolean {
  if (typeof explicit === 'boolean') return explicit

  // Proxies (Vercel, Cloudflare, most PaaS) terminate TLS and forward http, so
  // the original scheme only survives in this header.
  const forwarded = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase()
  const protocol = forwarded || url.protocol.replace(/:$/, '').toLowerCase()

  if (protocol === 'https') return true
  return !isLoopbackHost(url.hostname)
}

/** Hostnames that can only be a local machine. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    // 127.0.0.0/8
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  )
}

// exported for unit tests
export const __internal = { isLoopbackHost }
