import { createFerry } from '../../../src/index'

/**
 * One Ferry instance, shared by both route files under `api/submit/`.
 *
 * `basePath` must match where the function is mounted: it's what Ferry matches
 * inbound requests against AND what it appends to `FERRY_BASE_URL` when building
 * OAuth redirect URIs. So register the callbacks as:
 *   <FERRY_BASE_URL>/api/submit/hca/callback
 *   <FERRY_BASE_URL>/api/submit/hackatime/callback
 */

// `vercel dev` serves plain http://localhost, where a Secure cookie is dropped.
// Deployments (preview + production) are https, so keep Secure on there.
const isLocal =
  process.env.VERCEL_ENV === undefined || process.env.VERCEL_ENV === 'development'

const ferry = createFerry({
  basePath: '/api/submit',
  session: { secure: !isLocal },
})

export default {
  async fetch(request: Request): Promise<Response> {
    return (await ferry.handle(request)) ?? new Response('Not found', { status: 404 })
  },
}
