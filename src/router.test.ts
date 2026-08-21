import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFerry, type FerryConfig } from './index'

const BASE = 'https://app.example.com'

const config: FerryConfig = {
  baseUrl: BASE,
  hackClubAuth: { clientId: 'hca', clientSecret: 'hca-secret' },
  hackatime: { mode: 'off' },
  airtable: { apiKey: 'k', baseId: 'appX' },
  fillout: { formUrl: 'https://forms.example.com/x' },
  secret: 'x'.repeat(32),
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** Kick off auth and return the state + the session cookie to replay. */
async function startAuth(ferry: ReturnType<typeof createFerry>) {
  const res = await ferry.handle(new Request(`${BASE}/submit`))
  if (!res) throw new Error('expected a response')
  const location = res.headers.get('location')
  const setCookie = res.headers.get('set-cookie')
  if (!location || !setCookie)
    throw new Error('expected a redirect with a cookie')
  const state = new URL(location).searchParams.get('state')
  if (!state) throw new Error('expected a state param')
  return { res, state, cookie: setCookie.split(';')[0] ?? '' }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('mount matching', () => {
  it('returns null for paths outside basePath', async () => {
    const ferry = createFerry(config)
    expect(await ferry.handle(new Request(`${BASE}/somewhere-else`))).toBeNull()
  })

  it('serves /start as an alias for the mount root', async () => {
    const ferry = createFerry(config)
    const root = await ferry.handle(new Request(`${BASE}/submit`))
    const start = await ferry.handle(new Request(`${BASE}/submit/start`))
    expect(start?.status).toBe(302)
    expect(new URL(start?.headers.get('location') as string).origin).toBe(
      new URL(root?.headers.get('location') as string).origin
    )
  })

  it('keeps every route one segment deep (single-segment host routing)', async () => {
    const ferry = createFerry(config)
    // the old nested forms must not resurrect
    for (const p of ['/submit/hca/callback', '/submit/hackatime/callback']) {
      expect((await ferry.handle(new Request(`${BASE}${p}`)))?.status).toBe(404)
    }
  })

  it('404s unmatched paths under basePath', async () => {
    const ferry = createFerry(config)
    const res = await ferry.handle(new Request(`${BASE}/submit/nope`))
    expect(res?.status).toBe(404)
  })
})

describe('config errors', () => {
  it('500s with the missing fields listed', async () => {
    const ferry = createFerry({ baseUrl: BASE }) // nothing else configured
    const res = await ferry.handle(new Request(`${BASE}/submit`))
    expect(res?.status).toBe(500)
    const body = await res?.text()
    expect(body).toContain('hackClubAuth.clientId')
    expect(body).toContain('secret (FERRY_SECRET)')
  })
})

describe('hack club auth start', () => {
  it('redirects to the authorize endpoint and sets a session cookie', async () => {
    const ferry = createFerry(config)
    const { res, state } = await startAuth(ferry)

    expect(res.status).toBe(302)
    const location = new URL(res.headers.get('location') as string)
    expect(location.origin + location.pathname).toBe(
      'https://auth.hackclub.com/oauth/authorize'
    )
    expect(location.searchParams.get('client_id')).toBe('hca')
    expect(location.searchParams.get('redirect_uri')).toBe(
      'https://app.example.com/submit/hca'
    )
    expect(location.searchParams.get('scope')).toContain('basic_info')
    expect(state).toMatch(/^[0-9a-f]+$/)
    expect(res.headers.get('set-cookie')).toContain('ferry_session=')
  })
})

describe('session cookie security', () => {
  it('sets Secure over https without any configuration', async () => {
    const res = await createFerry(config).handle(
      new Request('https://app.example.com/submit')
    )
    expect(res?.headers.get('set-cookie')).toContain('Secure')
  })

  it('drops Secure on plain-http localhost, so local dev works unconfigured', async () => {
    const res = await createFerry({ ...config, baseUrl: undefined }).handle(
      new Request('http://localhost:5173/submit')
    )
    expect(res?.headers.get('set-cookie')).not.toContain('Secure')
  })

  it('treats a configured https baseUrl as authoritative over the request', async () => {
    // proxy terminates TLS and forwards plain http without x-forwarded-proto
    const res = await createFerry(config).handle(
      new Request('http://internal-host:8080/submit')
    )
    expect(res?.headers.get('set-cookie')).toContain('Secure')
  })

  it('honours x-forwarded-proto from a TLS-terminating proxy', async () => {
    const res = await createFerry({ ...config, baseUrl: undefined }).handle(
      new Request('http://app.example.com/submit', {
        headers: { 'x-forwarded-proto': 'https' },
      })
    )
    expect(res?.headers.get('set-cookie')).toContain('Secure')
  })

  it('still respects an explicit override', async () => {
    const res = await createFerry({
      ...config,
      session: { secure: false },
    }).handle(new Request('https://app.example.com/submit'))
    expect(res?.headers.get('set-cookie')).not.toContain('Secure')
  })
})

describe('hack club auth callback', () => {
  it('rejects a mismatched state', async () => {
    const ferry = createFerry(config)
    const { cookie } = await startAuth(ferry)
    const res = await ferry.handle(
      new Request(`${BASE}/submit/hca?code=abc&state=wrong`, {
        headers: { cookie },
      })
    )
    expect(res?.status).toBe(400)
  })

  it('with hackatime off, upserts and redirects to Fillout with the linking key', async () => {
    const ferry = createFerry(config) // hackatime: off
    const { state, cookie } = await startAuth(ferry)

    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/oauth/token')) {
          return json({ access_token: 'tok', token_type: 'Bearer' })
        }
        if (url.endsWith('/api/v1/me')) {
          return json({
            identity: {
              id: 'u1',
              verification_status: 'verified',
              ysws_eligible: true,
              first_name: 'Ada',
              last_name: 'Lovelace',
              slack_id: 'U123',
              primary_email: 'ada@example.com',
            },
          })
        }
        // Airtable: upsert creates the row, then the token PATCH.
        if (url.endsWith('/appX/User') && init?.method === 'PATCH') {
          return json({
            records: [{ id: 'recNew', fields: {} }],
            createdRecords: ['recNew'],
          })
        }
        if (url.includes('/User/recNew') && init?.method === 'PATCH') {
          return json({ id: 'recNew', fields: {} })
        }
        throw new Error(`unexpected fetch: ${url}`)
      }
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await ferry.handle(
      new Request(`${BASE}/submit/hca?code=abc&state=${state}`, {
        headers: { cookie },
      })
    )
    expect(res?.status).toBe(302)
    const loc = new URL(res?.headers.get('location') as string)
    expect(loc.origin + loc.pathname).toBe('https://forms.example.com/x')
    expect(loc.searchParams.get('auth_token')).toMatch(/^[0-9a-f]{32}$/)
    expect(res?.headers.get('set-cookie')).toContain('ferry_session=')
  })

  it('redirects a needs_submission user to HCA verification', async () => {
    const ferry = createFerry(config)
    const { state, cookie } = await startAuth(ferry)

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input)
        if (url.endsWith('/oauth/token')) {
          return json({ access_token: 'tok', token_type: 'Bearer' })
        }
        return json({
          identity: { id: 'u3', verification_status: 'needs_submission' },
        })
      })
    )

    const res = await ferry.handle(
      new Request(`${BASE}/submit/hca?code=abc&state=${state}`, {
        headers: { cookie },
      })
    )
    expect(res?.status).toBe(302)
    expect(res?.headers.get('location')).toBe(
      'https://auth.hackclub.com/verifications/new'
    )
  })

  it('blocks an ineligible user with a 403', async () => {
    const ferry = createFerry(config)
    const { state, cookie } = await startAuth(ferry)

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input)
        if (url.endsWith('/oauth/token')) {
          return json({ access_token: 'tok', token_type: 'Bearer' })
        }
        return json({
          identity: { id: 'u2', verification_status: 'ineligible' },
        })
      })
    )

    const res = await ferry.handle(
      new Request(`${BASE}/submit/hca?code=abc&state=${state}`, {
        headers: { cookie },
      })
    )
    expect(res?.status).toBe(403)
    expect((await res?.text()) ?? '').toContain('not eligible')
  })
})

describe('hackatime flow', () => {
  const htConfig: FerryConfig = {
    ...config,
    hackatime: { mode: 'required', clientId: 'ht', clientSecret: 'ht-secret' },
  }

  /** Mock the Hack Club callback for a brand-new user (no Hackatime token). */
  function hcaNewUserMock() {
    return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('auth.hackclub.com') && url.endsWith('/oauth/token')) {
        return json({ access_token: 'hca-tok', token_type: 'Bearer' })
      }
      if (url.endsWith('/api/v1/me')) {
        return json({
          identity: {
            id: 'u1',
            verification_status: 'verified',
            ysws_eligible: true,
            slack_id: 'U123',
          },
        })
      }
      // Upsert creates the row (id in createdRecords) ...
      if (url.endsWith('/appX/User') && method === 'PATCH') {
        return json({
          records: [{ id: 'recNew', fields: {} }],
          createdRecords: ['recNew'],
        })
      }
      // ... then the create-only Auth Token PATCH.
      if (url.includes('/User/recNew') && method === 'PATCH') {
        return json({ id: 'recNew', fields: {} })
      }
      throw new Error(`unexpected fetch: ${method} ${url}`)
    })
  }

  it('redirects a user with no Hackatime token to Hackatime OAuth', async () => {
    const ferry = createFerry(htConfig)
    const { state, cookie } = await startAuth(ferry)
    vi.stubGlobal('fetch', hcaNewUserMock())

    const res = await ferry.handle(
      new Request(`${BASE}/submit/hca?code=abc&state=${state}`, {
        headers: { cookie },
      })
    )
    expect(res?.status).toBe(302)
    const loc = new URL(res?.headers.get('location') as string)
    expect(loc.origin + loc.pathname).toBe(
      'https://hackatime.hackclub.com/oauth/authorize'
    )
    expect(loc.searchParams.get('redirect_uri')).toBe(
      'https://app.example.com/submit/hackatime'
    )
    expect(res?.headers.get('set-cookie')).toContain('ferry_session=')
  })

  it('reuses a stored Hackatime token without a re-login', async () => {
    const ferry = createFerry(htConfig)
    const { state, cookie } = await startAuth(ferry)

    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        if (url.includes('auth.hackclub.com') && url.endsWith('/oauth/token')) {
          return json({ access_token: 'hca-tok', token_type: 'Bearer' })
        }
        if (url.endsWith('/api/v1/me')) {
          return json({
            identity: {
              id: 'u1',
              verification_status: 'verified',
              slack_id: 'U123',
            },
          })
        }
        // Upsert returns the existing user (token preserved, HT token present,
        // no linked projects yet) — no create-only token PATCH.
        if (url.endsWith('/appX/User') && method === 'PATCH') {
          return json({
            records: [
              {
                id: 'recExisting',
                fields: {
                  'Auth Token': 'kept',
                  'Hackatime Token': 'stored-tok',
                },
              },
            ],
            createdRecords: [],
          })
        }
        // Reuse path: fetch projects with the decrypted token, then create.
        if (
          url.includes('hackatime.hackclub.com/api/v1/authenticated/projects')
        ) {
          return json({ projects: [{ name: 'p', total_seconds: 10 }] })
        }
        if (url.includes('api.airtable.com') && method === 'POST') {
          return json({ records: [{ id: 'recProj', fields: {} }] })
        }
        throw new Error(`unexpected fetch: ${url} (${method})`)
      }
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await ferry.handle(
      new Request(`${BASE}/submit/hca?code=abc&state=${state}`, {
        headers: { cookie },
      })
    )
    // No Hackatime OAuth redirect — straight to Fillout.
    expect(res?.status).toBe(302)
    expect(res?.headers.get('location')).toContain('forms.example.com')
    // Never hit the Hackatime token endpoint (no re-login).
    const calledUrls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(
      calledUrls.some((u) => u.includes('hackatime.hackclub.com/oauth/token'))
    ).toBe(false)
  })

  it('completes the Hackatime callback: syncs projects and redirects to Fillout', async () => {
    const ferry = createFerry(htConfig)

    // Drive through Hack Club to reach the Hackatime authorize redirect.
    const { state: hcState, cookie: hcCookie } = await startAuth(ferry)
    vi.stubGlobal('fetch', hcaNewUserMock())
    const toHackatime = await ferry.handle(
      new Request(`${BASE}/submit/hca?code=abc&state=${hcState}`, {
        headers: { cookie: hcCookie },
      })
    )
    const htState = new URL(
      toHackatime?.headers.get('location') as string
    ).searchParams.get('state') as string
    const htCookie =
      (toHackatime?.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
    vi.unstubAllGlobals()

    // Now the Hackatime callback.
    const created: unknown[] = []
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        if (
          url.includes('hackatime.hackclub.com') &&
          url.endsWith('/oauth/token')
        ) {
          return json({ access_token: 'ht-tok', token_type: 'Bearer' })
        }
        if (url.endsWith('/api/v1/authenticated/me')) {
          return json({ id: 42, slack_id: 'U123' })
        }
        if (url.includes('/api/v1/authenticated/projects')) {
          return json({
            projects: [
              { name: 'ferry', total_seconds: 3600, archived: false },
              { name: 'old', total_seconds: 60, archived: true },
            ],
          })
        }
        // updateUserHackatime PATCH; the response's (empty) project links mean
        // no existing rows to reconcile against.
        if (url.includes('/User/recNew') && method === 'PATCH') {
          return json({ id: 'recNew', fields: {} })
        }
        if (url.includes('api.airtable.com') && method === 'POST') {
          created.push(JSON.parse(init?.body as string))
          return json({ records: [{ id: 'recProj', fields: {} }] })
        }
        throw new Error(`unexpected fetch: ${url}`)
      }
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await ferry.handle(
      new Request(`${BASE}/submit/hackatime?code=xyz&state=${htState}`, {
        headers: { cookie: htCookie },
      })
    )
    expect(res?.status).toBe(302)
    const loc = new URL(res?.headers.get('location') as string)
    expect(loc.origin + loc.pathname).toBe('https://forms.example.com/x')
    expect(loc.searchParams.get('auth_token')).toMatch(/^[0-9a-f]{32}$/)

    // Only the non-archived project should have been written.
    const body = created[0] as {
      records: { fields: Record<string, unknown> }[]
    }
    expect(body.records).toHaveLength(1)
    expect(body.records[0]?.fields.Name).toBe('ferry')
    expect(body.records[0]?.fields.Time).toBe(3600)
  })
})
