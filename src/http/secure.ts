/**
 * Whether the session cookie should carry the `Secure` attribute.
 *
 * Browsers silently drop a `Secure` cookie sent over plain http, which would
 * break the flow on `http://localhost`. Rather than make every host pass
 * `session: { secure: false }` in dev, Ferry works it out from the request.
 *
 * This reads the protocol rather than sniffing `NODE_ENV`, because `NODE_ENV`
 * isn't set on every runtime — `wrangler dev`, for one, exposes `process.env`
 * containing only the vars from `.dev.vars`.
 */
export function shouldUseSecureCookie(
  request: Request,
  url: URL,
  opts: { explicit?: boolean; baseUrl?: string }
): boolean {
  if (typeof opts.explicit === 'boolean') return opts.explicit

  // A configured public origin is authoritative: a TLS-terminating proxy can
  // forward plain http without setting x-forwarded-proto, and baseUrl is
  // already what Ferry trusts when building OAuth redirect URIs.
  if (opts.baseUrl) {
    return opts.baseUrl.trim().toLowerCase().startsWith('https:')
  }

  const forwarded = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase()
  return (forwarded || url.protocol.replace(/:$/, '').toLowerCase()) === 'https'
}
