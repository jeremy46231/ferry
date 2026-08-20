import { createFerry } from '../../../src/index'

/**
 * One Ferry instance, shared by both route files under `api/submit/`.
 *
 * `basePath` must match where the function is mounted: it's what Ferry matches
 * inbound requests against AND what it appends to `FERRY_BASE_URL` when building
 * OAuth redirect URIs. So register the callbacks as:
 *   <FERRY_BASE_URL>/api/submit/hca/callback
 *   <FERRY_BASE_URL>/api/submit/hackatime/callback
 *
 * Cookie `Secure` needs no configuration — Ferry drops it only for plain-http
 * loopback requests, so `vercel dev` and real deployments both work as-is.
 */
const ferry = createFerry({ basePath: '/api/submit' })

export default {
  async fetch(request: Request): Promise<Response> {
    return (await ferry.handle(request)) ?? new Response('Not found', { status: 404 })
  },
}
