import { createFerry } from '../../../../src/index'

/**
 * The entire Vercel integration: one file.
 *
 * Ferry's routes are all one segment under `basePath` (`start`, `hca`,
 * `hackatime`), and a single dynamic segment is the one kind of dynamic route
 * a plain `api/` directory reliably serves — so `[path].ts` catches all three.
 *
 * `basePath` must match where the file sits. It's what Ferry matches inbound
 * requests against AND what it appends to the origin for OAuth redirect URIs,
 * so register these callbacks on both OAuth apps:
 *   <FERRY_BASE_URL>/api/submit/hca
 *   <FERRY_BASE_URL>/api/submit/hackatime
 */
const ferry = createFerry({ basePath: '/api/submit' })

export default {
  async fetch(request: Request): Promise<Response> {
    return (await ferry.handle(request)) ?? new Response('Not found', { status: 404 })
  },
}
