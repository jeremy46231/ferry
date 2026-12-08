import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type AirtableConfig,
  findUserBySlackId,
  seedConfigValue,
  syncUserProjects,
  upsertUser,
} from './airtable'
import type { HcaIdentity } from './hca'

type Rec = { id?: string; fields: Record<string, unknown> }
type Body = { records: Rec[] }

const cfg: AirtableConfig = {
  apiKey: 'key',
  baseId: 'appX',
  tables: {
    users: 'User',
    hackatimeProjects: 'Hackatime Projects',
    submissions: 'YSWS Project Submission',
    config: 'YSWS Config',
  },
}

const identity: HcaIdentity = {
  id: 'ident!abc',
  slack_id: 'U06UYA5GMB5',
  first_name: 'Jeremy',
  last_name: 'Woolley',
  primary_email: 'jeremy@example.com',
  birthday: '2000-01-01',
  phone_number: '+18028675309',
  addresses: [
    {
      line_1: '212 Battery St',
      line_2: '#3',
      city: 'Burlington',
      state: 'Vermont',
      postal_code: '05401',
      country: 'US',
      primary: true,
    },
  ],
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('findUserBySlackId()', () => {
  it('URL-encodes the table and queries by Slack ID', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      expect(url).toContain('/appX/User?')
      expect(url).toContain('filterByFormula=')
      expect(decodeURIComponent(url)).toContain("{Slack ID} = 'U06UYA5GMB5'")
      return json({ records: [{ id: 'rec1', fields: {} }] })
    })
    vi.stubGlobal('fetch', fetchMock)

    const rec = await findUserBySlackId(cfg, 'U06UYA5GMB5')
    expect(rec?.id).toBe('rec1')
  })

  it('returns null when no record matches', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ records: [] }))
    )
    expect(await findUserBySlackId(cfg, 'Uxxx')).toBeNull()
  })
})

describe('upsertUser()', () => {
  it('upserts a new row in one request, then writes a minted Auth Token', async () => {
    let upsertBody:
      | { performUpsert?: { fieldsToMergeOn: string[] }; records: [Rec] }
      | undefined
    let tokenBody: { fields: Record<string, unknown> } | undefined
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        const body = init?.body ? JSON.parse(init.body as string) : undefined
        if (url.endsWith('/appX/User') && init?.method === 'PATCH') {
          upsertBody = body
          return json({
            records: [{ id: 'recNew', fields: body.records[0].fields }],
            createdRecords: ['recNew'],
          })
        }
        if (url.includes('/User/recNew') && init?.method === 'PATCH') {
          tokenBody = body
          return json({ id: 'recNew', fields: body.fields })
        }
        throw new Error(`unexpected: ${init?.method} ${url}`)
      }
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await upsertUser(cfg, identity)
    expect(result.created).toBe(true)
    expect(result.authToken).toMatch(/^[0-9a-f]{32}$/)
    // merges on Slack ID; identity fields ride the upsert, Auth Token does not.
    expect(upsertBody?.performUpsert?.fieldsToMergeOn).toEqual(['Slack ID'])
    expect(upsertBody?.records[0].fields['Slack ID']).toBe('U06UYA5GMB5')
    expect(upsertBody?.records[0].fields['First Name']).toBe('Jeremy')
    expect(upsertBody?.records[0].fields.Email).toBe('jeremy@example.com')
    expect(upsertBody?.records[0].fields.Birthday).toBe('2000-01-01')
    expect(upsertBody?.records[0].fields['Phone Number']).toBe('+18028675309')
    expect(upsertBody?.records[0].fields['Address (Line 1)']).toBe(
      '212 Battery St'
    )
    expect(upsertBody?.records[0].fields['Auth Token']).toBeUndefined()
    // the token is written by the create-only follow-up PATCH.
    expect(tokenBody?.fields['Auth Token']).toBe(result.authToken)
  })

  it('updates an existing row in one request and keeps its Auth Token', async () => {
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        const body = init?.body ? JSON.parse(init.body as string) : undefined
        if (url.endsWith('/appX/User') && init?.method === 'PATCH') {
          expect(body.records[0].fields['First Name']).toBe('Jeremy')
          expect(body.records[0].fields['Auth Token']).toBeUndefined()
          return json({
            records: [
              {
                id: 'recExisting',
                fields: { 'Auth Token': 'kept-token', 'First Name': 'Jeremy' },
              },
            ],
            createdRecords: [],
          })
        }
        throw new Error(`unexpected second call: ${init?.method} ${url}`)
      }
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await upsertUser(cfg, identity)
    expect(result.created).toBe(false)
    expect(result.authToken).toBe('kept-token')
    // one request only — no create-only follow-up PATCH.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  /** Run an upsert against an existing row and return the fields it sent. */
  async function upsertedFields(
    ident: HcaIdentity
  ): Promise<Record<string, unknown>> {
    let sent: Record<string, unknown> = {}
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        sent = JSON.parse(init?.body as string).records[0].fields
        return json({
          records: [{ id: 'recExisting', fields: { 'Auth Token': 'kept' } }],
          createdRecords: [],
        })
      })
    )
    await upsertUser(cfg, ident)
    return sent
  }

  it("falls back to the primary address's phone number", async () => {
    const fields = await upsertedFields({
      ...identity,
      phone_number: undefined,
      addresses: [{ ...identity.addresses?.[0], phone_number: '+15550100' }],
    })
    expect(fields['Phone Number']).toBe('+15550100')
  })

  it('leaves Phone Number out when the identity has none', async () => {
    const fields = await upsertedFields({
      ...identity,
      phone_number: undefined,
    })
    expect('Phone Number' in fields).toBe(false)
  })

  it('retries without Phone Number when the base has no such field', async () => {
    const sent: Record<string, unknown>[] = []
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        const fields = JSON.parse(init?.body as string).records[0].fields
        sent.push(fields)
        if ('Phone Number' in fields) {
          return json(
            {
              error: {
                type: 'UNKNOWN_FIELD_NAME',
                message: 'Unknown field name: "Phone Number"',
              },
            },
            422
          )
        }
        return json({
          records: [{ id: 'recExisting', fields: { 'Auth Token': 'kept' } }],
          createdRecords: [],
        })
      })
    )

    const result = await upsertUser(cfg, identity)
    expect(result.authToken).toBe('kept')
    expect(sent).toHaveLength(2)
    expect('Phone Number' in (sent[1] ?? {})).toBe(false)
    expect(sent[1]?.['First Name']).toBe('Jeremy')
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })

  it('does not swallow an unknown-field error for any other field', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json(
          {
            error: {
              type: 'UNKNOWN_FIELD_NAME',
              message: 'Unknown field name: "Birthday"',
            },
          },
          422
        )
      )
    )
    await expect(upsertUser(cfg, identity)).rejects.toThrow(/Birthday/)
  })

  it('throws when the identity has no Slack ID', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(
      upsertUser(cfg, { ...identity, slack_id: undefined })
    ).rejects.toThrow(/Slack ID/)
  })
})

describe('syncUserProjects()', () => {
  it('updates changed rows in place, creates new ones, and never deletes', async () => {
    const calls: { method: string; url: string; body?: Body }[] = []
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        const body = init?.body ? JSON.parse(init.body as string) : undefined
        calls.push({ method, url, body })
        if (method === 'GET' && url.includes('filterByFormula')) {
          return json({
            records: [
              { id: 'recA', fields: { Name: 'ferry', Time: 3600 } },
              { id: 'recB', fields: { Name: 'old', Time: 100 } },
            ],
          })
        }
        return json({ records: [] })
      }
    )
    vi.stubGlobal('fetch', fetchMock)

    await syncUserProjects(
      cfg,
      'recUser',
      ['recA', 'recB'],
      [
        { name: 'ferry', seconds: 7200 }, // matched, time changed -> update
        { name: 'fresh', seconds: 50 }, // new -> create
        // 'old' is absent -> should be left alone (no delete)
      ]
    )

    const patch = calls.find((c) => c.method === 'PATCH')
    expect(patch?.body?.records).toEqual([
      { id: 'recA', fields: { Time: 7200 } },
    ])
    const post = calls.find((c) => c.method === 'POST')
    expect(post?.body?.records[0]?.fields.Name).toBe('fresh')
    expect(post?.body?.records[0]?.fields.Time).toBe(50)
    expect(post?.body?.records[0]?.fields.User).toEqual(['recUser'])
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  it('skips the read and only creates when there are no existing rows', async () => {
    const calls: string[] = []
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${String(input)}`)
        return json({ records: [] })
      }
    )
    vi.stubGlobal('fetch', fetchMock)

    await syncUserProjects(cfg, 'recUser', [], [{ name: 'a', seconds: 1 }])

    expect(calls.some((c) => c.includes('filterByFormula'))).toBe(false)
    expect(calls.filter((c) => c.startsWith('POST'))).toHaveLength(1)
  })
})

describe('seedConfigValue()', () => {
  it('leaves an existing value alone', async () => {
    const calls: string[] = []
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${String(input)}`)
        return json({
          records: [
            {
              id: 'recCfg',
              fields: { Key: 'Start Date', Value: '2026-07-01' },
            },
          ],
        })
      }
    )
    vi.stubGlobal('fetch', fetchMock)

    expect(await seedConfigValue(cfg, 'Start Date', '2026-09-01')).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('/appX/YSWS%20Config?')
  })

  it('fills a row whose value is blank', async () => {
    const calls: {
      method: string
      body?: { fields: Record<string, unknown> }
    }[] = []
    const fetchMock = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          method: init?.method ?? 'GET',
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
        })
        if (!init?.method)
          return json({
            records: [{ id: 'recCfg', fields: { Key: 'Start Date' } }],
          })
        return json({ id: 'recCfg', fields: {} })
      }
    )
    vi.stubGlobal('fetch', fetchMock)

    expect(await seedConfigValue(cfg, 'Start Date', '2026-09-01')).toBe(true)
    const patch = calls.find((c) => c.method === 'PATCH')
    expect(patch?.body?.fields.Value).toBe('2026-09-01')
  })

  it('creates the row when the key is missing entirely', async () => {
    const calls: { method: string; body?: Body }[] = []
    const fetchMock = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          method: init?.method ?? 'GET',
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
        })
        if (!init?.method) return json({ records: [] })
        return json({ records: [{ id: 'recNew', fields: {} }] })
      }
    )
    vi.stubGlobal('fetch', fetchMock)

    expect(await seedConfigValue(cfg, 'Start Date', '2026-09-01')).toBe(true)
    const post = calls.find((c) => c.method === 'POST')
    expect(post?.body?.records[0]?.fields).toEqual({
      Key: 'Start Date',
      Value: '2026-09-01',
    })
  })
})
