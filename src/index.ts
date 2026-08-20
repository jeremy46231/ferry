import { type ResolvedConfig, resolveConfig, validateConfig } from './config'
import { type ConnectMiddleware, toNodeMiddleware } from './http/node'
import { textResponse } from './http/pages'
import { shouldUseSecureCookie } from './http/secure'
import { createSessionStore, type SessionStore } from './lib/session'
import { handleFerryRequest } from './router'
import type { FerryConfig } from './types'

export type { ResolvedConfig } from './config'
export type {
  ConnectMiddleware,
  NodeRequestLike,
  NodeResponseLike,
} from './http/node'
export { toNodeMiddleware } from './http/node'
export type { FerryConfig, SessionData } from './types'

export interface Ferry {
  /** The fully-resolved configuration (env + overrides). */
  readonly config: ResolvedConfig
  /**
   * Handle a request. Returns a `Response` for routes Ferry owns (under
   * `basePath`), or `null` when the path is not Ferry's — respond `404`.
   *
   * Never throws: internal failures produce an error `Response` and a
   * `console.error` on the server.
   */
  handle(request: Request): Promise<Response | null>
  /**
   * Connect-style `(req, res, next)` middleware wrapping {@link handle}, for
   * Node servers (Vite, Express, Connect, raw `http`). Web-native hosts
   * (SvelteKit, Next.js, Workers, Deno) should call {@link handle} directly.
   */
  middleware(): ConnectMiddleware
}

/** Does `pathname` fall under `basePath` (the prefix itself or a child)? */
function isUnderBasePath(pathname: string, basePath: string): boolean {
  if (basePath === '/') return true
  return pathname === basePath || pathname.startsWith(`${basePath}/`)
}

/**
 * Create a Ferry instance for a single YSWS program.
 *
 * Config is read from the environment and merged with any explicit overrides
 * passed here. Missing required config is reported as an error `Response` at
 * request time rather than throwing on construction.
 */
export function createFerry(options: FerryConfig = {}): Ferry {
  const config = resolveConfig(options)

  // Built lazily once the secret is known to be present (see handle()), and
  // keyed on `secure` — which is per-request when auto-detected, but only ever
  // takes two values, so at most two stores are ever created.
  const sessionStores = new Map<boolean, SessionStore>()
  function getSessionStore(secret: string, secure: boolean): SessionStore {
    let store = sessionStores.get(secure)
    if (!store) {
      store = createSessionStore({
        secret,
        cookieName: config.session.cookieName,
        path: config.basePath,
        ttlSeconds: config.session.ttlSeconds,
        secure,
      })
      sessionStores.set(secure, store)
    }
    return store
  }

  async function handle(request: Request): Promise<Response | null> {
    try {
      const url = new URL(request.url)
      if (!isUnderBasePath(url.pathname, config.basePath)) return null

      const problems = validateConfig(config)
      if (problems.length > 0) {
        const detail = problems.map((p) => `  - ${p}`).join('\n')
        console.error(`[ferry] misconfigured:\n${detail}`)
        return textResponse(
          500,
          `Ferry is misconfigured. Missing/invalid:\n${detail}`
        )
      }

      // Secret is guaranteed present by validateConfig above; re-checked here
      // to satisfy the type checker (belt-and-suspenders).
      const secret = config.secret
      if (!secret) return textResponse(500, 'Ferry is misconfigured.')
      const session = getSessionStore(
        secret,
        shouldUseSecureCookie(request, url, {
          explicit: config.session.secure,
          baseUrl: config.baseUrl,
        })
      )

      return await handleFerryRequest(request, url, {
        config,
        session,
      })
    } catch (err) {
      console.error('[ferry] unhandled error in handle():', err)
      return textResponse(500, 'Ferry encountered an internal error.')
    }
  }

  return {
    config,
    handle,
    middleware: () => toNodeMiddleware(handle),
  }
}
