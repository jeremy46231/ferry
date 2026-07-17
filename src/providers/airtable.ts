import type { ResolvedConfig } from '../config'
import { randomToken } from '../lib/random'
import type { HcaIdentity } from './hca'

/**
 * Thin Airtable REST client (no SDK — just `fetch`, so it stays edge-safe).
 * Only the operations Ferry needs: find/create/update the `User` row.
 */

const API_ROOT = 'https://api.airtable.com/v0'

export interface AirtableConfig {
  apiKey: string
  baseId: string
  tables: ResolvedConfig['airtable']['tables']
}

/** Field names on the `User` table (as they appear in Airtable). */
const USER_FIELDS = {
  slackId: 'Slack ID',
  firstName: 'First Name',
  lastName: 'Last Name',
  email: 'Email',
  birthday: 'Birthday',
  addressLine1: 'Address (Line 1)',
  addressLine2: 'Address (Line 2)',
  city: 'City',
  stateProvince: 'State / Province',
  country: 'Country',
  zip: 'ZIP / Postal Code',
  authToken: 'Auth Token',
  hackatimeToken: 'Hackatime Token',
  hackatimeUserId: 'Hackatime User ID',
  hackatimeProjects: 'Hackatime Projects',
} as const

/** Field names on the `Hackatime Projects` table. */
const PROJECT_FIELDS = {
  name: 'Name',
  time: 'Time',
  user: 'User',
} as const

/** Chunk an array into groups of at most `size` (Airtable batch limit is 10). */
function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size))
  return out
}

export interface AirtableRecord<F = Record<string, unknown>> {
  id: string
  fields: F
  createdTime?: string
}

interface ListResponse<F> {
  records: AirtableRecord<F>[]
  offset?: string
}

/** Require Airtable credentials from config (guaranteed by validateConfig, but
 * narrowed here without a non-null assertion). */
export function requireAirtable(config: ResolvedConfig): AirtableConfig {
  const { apiKey, baseId, tables } = config.airtable
  if (!apiKey || !baseId) {
    throw new Error('Airtable credentials are not configured')
  }
  return { apiKey, baseId, tables }
}

async function airtableFetch<T>(
  cfg: AirtableConfig,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await fetch(`${API_ROOT}/${cfg.baseId}/${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${cfg.apiKey}`,
      'content-type': 'application/json',
      ...init.headers,
    },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(
      `airtable ${init.method ?? 'GET'} ${path} failed (${res.status}): ${text}`
    )
  }
  return (await res.json()) as T
}

/** Escape a value for safe interpolation into an Airtable formula string. */
function formulaString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

/** Look up a User row by Slack ID; returns null if none exists. */
export async function findUserBySlackId(
  cfg: AirtableConfig,
  slackId: string
): Promise<AirtableRecord | null> {
  const table = encodeURIComponent(cfg.tables.users)
  const formula = `{${USER_FIELDS.slackId}} = ${formulaString(slackId)}`
  // Encode with %20 (not URLSearchParams, which uses `+`) so Airtable parses
  // the formula's spaces correctly.
  const path = `${table}?filterByFormula=${encodeURIComponent(formula)}&maxRecords=1`
  const data = await airtableFetch<ListResponse<Record<string, unknown>>>(
    cfg,
    path
  )
  return data.records[0] ?? null
}

/** Map an HCA identity onto writable `User` fields. */
function identityToUserFields(identity: HcaIdentity): Record<string, unknown> {
  const address =
    identity.addresses?.find((a) => a.primary) ?? identity.addresses?.[0]

  const fields: Record<string, unknown> = {
    [USER_FIELDS.slackId]: identity.slack_id,
    [USER_FIELDS.firstName]: identity.first_name,
    [USER_FIELDS.lastName]: identity.last_name,
    [USER_FIELDS.email]: identity.primary_email,
    [USER_FIELDS.birthday]: identity.birthday,
    [USER_FIELDS.addressLine1]: address?.line_1,
    [USER_FIELDS.addressLine2]: address?.line_2,
    [USER_FIELDS.city]: address?.city,
    [USER_FIELDS.stateProvince]: address?.state,
    [USER_FIELDS.country]: address?.country,
    [USER_FIELDS.zip]: address?.postal_code,
  }

  // Drop undefined so we never clobber existing values with blanks.
  for (const key of Object.keys(fields)) {
    if (fields[key] === undefined) delete fields[key]
  }
  return fields
}

export interface UpsertResult {
  record: AirtableRecord
  authToken: string
  created: boolean
}

interface UpsertResponse {
  records: AirtableRecord[]
  createdRecords?: string[]
}

/**
 * Create or update the User row for an identity, keyed on Slack ID, in a single
 * Airtable `performUpsert` request rather than a find-then-write round trip.
 *
 * The identity fields never include `Auth Token`, so an existing row keeps
 * whatever token it already has. Ferry mints a token only for a freshly-created
 * row — a second PATCH, since one upsert can't set a create-only field — and
 * backfills one for the rare existing row that somehow lacks one.
 */
export async function upsertUser(
  cfg: AirtableConfig,
  identity: HcaIdentity
): Promise<UpsertResult> {
  if (!identity.slack_id) {
    throw new Error('cannot upsert a User without a Slack ID')
  }
  const table = encodeURIComponent(cfg.tables.users)
  const fields = identityToUserFields(identity)

  const res = await airtableFetch<UpsertResponse>(cfg, table, {
    method: 'PATCH',
    body: JSON.stringify({
      performUpsert: { fieldsToMergeOn: [USER_FIELDS.slackId] },
      records: [{ fields }],
      typecast: true,
    }),
  })
  const record = res.records[0]
  if (!record) throw new Error('airtable upsert returned no record')
  const created = res.createdRecords?.includes(record.id) ?? false

  const existingToken = record.fields[USER_FIELDS.authToken]
  if (
    !created &&
    typeof existingToken === 'string' &&
    existingToken.length > 0
  ) {
    return { record, authToken: existingToken, created: false }
  }

  // New row (or an existing one missing a token): mint and write it.
  const authToken = randomToken()
  const patched = await airtableFetch<AirtableRecord>(
    cfg,
    `${table}/${record.id}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        fields: { [USER_FIELDS.authToken]: authToken },
        typecast: true,
      }),
    }
  )
  return { record: patched, authToken, created }
}

/** Read the stored Hackatime access token from a User record, if any. */
export function hackatimeTokenOf(record: AirtableRecord): string | undefined {
  const token = record.fields[USER_FIELDS.hackatimeToken]
  return typeof token === 'string' && token.length > 0 ? token : undefined
}

/** Store the Hackatime access token + numeric user id on a User record. */
export function updateUserHackatime(
  cfg: AirtableConfig,
  recordId: string,
  data: { token: string; userId: number }
): Promise<AirtableRecord> {
  const table = encodeURIComponent(cfg.tables.users)
  return airtableFetch<AirtableRecord>(cfg, `${table}/${recordId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      fields: {
        [USER_FIELDS.hackatimeToken]: data.token,
        [USER_FIELDS.hackatimeUserId]: data.userId,
      },
      typecast: true,
    }),
  })
}

export interface ProjectSnapshot {
  name: string
  seconds: number
}

interface ExistingProject {
  id: string
  name: string
  seconds: number
}

/** Read specific Hackatime Projects rows (id, name, time) by record id. */
async function getProjectsByIds(
  cfg: AirtableConfig,
  ids: string[]
): Promise<ExistingProject[]> {
  if (ids.length === 0) return []
  const table = encodeURIComponent(cfg.tables.hackatimeProjects)
  const out: ExistingProject[] = []
  for (const group of chunk(ids, 50)) {
    const formula = `OR(${group
      .map((id) => `RECORD_ID() = ${formulaString(id)}`)
      .join(',')})`
    const path = `${table}?filterByFormula=${encodeURIComponent(formula)}&pageSize=50`
    const data = await airtableFetch<ListResponse<Record<string, unknown>>>(
      cfg,
      path
    )
    for (const rec of data.records) {
      const name = rec.fields[PROJECT_FIELDS.name]
      if (typeof name !== 'string') continue
      const time = rec.fields[PROJECT_FIELDS.time]
      out.push({
        id: rec.id,
        name,
        seconds: typeof time === 'number' ? time : 0,
      })
    }
  }
  return out
}

/**
 * Sync a fresh Hackatime snapshot onto a user's project rows *without* deleting
 * and recreating them — so any extra metadata on a row survives and its record
 * id stays stable. Projects are matched by name (unique per user in Hackatime):
 *
 *   - name already present, time changed -> PATCH just the `Time`
 *   - name not present yet               -> create the row
 *   - a row whose project no longer appears -> left untouched
 *
 * Vanished projects are intentionally NOT removed, so metadata on them is never
 * destroyed. Because matching is by name, a project that reappears re-uses its
 * existing row rather than creating a duplicate.
 */
export async function syncUserProjects(
  cfg: AirtableConfig,
  userRecordId: string,
  existingProjectIds: string[],
  projects: ProjectSnapshot[]
): Promise<void> {
  const existing = await getProjectsByIds(cfg, existingProjectIds)
  const byName = new Map(existing.map((p) => [p.name, p]))

  const toCreate: ProjectSnapshot[] = []
  const toUpdate: { id: string; seconds: number }[] = []
  for (const p of projects) {
    const match = byName.get(p.name)
    if (!match) toCreate.push(p)
    else if (match.seconds !== p.seconds)
      toUpdate.push({ id: match.id, seconds: p.seconds })
  }

  const table = encodeURIComponent(cfg.tables.hackatimeProjects)
  const writes: Promise<unknown>[] = []

  for (const group of chunk(toUpdate, 10)) {
    writes.push(
      airtableFetch(cfg, table, {
        method: 'PATCH',
        body: JSON.stringify({
          records: group.map((u) => ({
            id: u.id,
            fields: { [PROJECT_FIELDS.time]: u.seconds },
          })),
          typecast: true,
        }),
      })
    )
  }
  for (const group of chunk(toCreate, 10)) {
    writes.push(
      airtableFetch(cfg, table, {
        method: 'POST',
        body: JSON.stringify({
          records: group.map((p) => ({
            fields: {
              [PROJECT_FIELDS.name]: p.name,
              [PROJECT_FIELDS.time]: p.seconds,
              [PROJECT_FIELDS.user]: [userRecordId],
            },
          })),
          typecast: true,
        }),
      })
    )
  }

  // Independent record sets (distinct ids) — safe to run concurrently.
  await Promise.all(writes)
}

/** Read the linked Hackatime Projects record ids from a User record. */
export function projectIdsOf(record: AirtableRecord): string[] {
  const ids = record.fields[USER_FIELDS.hackatimeProjects]
  return Array.isArray(ids) ? (ids as string[]) : []
}
