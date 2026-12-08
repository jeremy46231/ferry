/**
 * User-supplied configuration for {@link createFerry}.
 *
 * Every field is optional. Values resolve from environment variables first and
 * these overrides win over them, so a host can configure Ferry entirely through
 * `FERRY_*` vars, entirely in code, or with any mix of the two. Anything still
 * missing when a request arrives is reported as a clear error `Response` rather
 * than a boot-time crash.
 *
 * This file describes what each option is. `.env.example` is the place that
 * covers how to obtain the values and set up the services behind them, and
 * `DESIGN.md` has the wider picture.
 */
export interface FerryConfig {
  /**
   * Public origin Ferry is served from, e.g. `https://ysws.example.com`, with
   * no trailing path. Ferry uses it to build the OAuth redirect URIs it hands
   * to Hack Club Auth and Hackatime, and to decide whether the session cookie
   * is marked `Secure`. Left unset, Ferry reads the origin off each incoming
   * request, which is fine locally but wrong behind a proxy that terminates TLS
   * and on preview deployments that each get their own hostname.
   *
   * Env: `FERRY_BASE_URL`.
   */
  baseUrl?: string

  /**
   * Path prefix Ferry answers on. Requests outside it make `handle()` return
   * `null` so the host can serve its own pages. Every route sits exactly one
   * segment under this prefix (`/start`, `/hca`, `/hackatime`), and the
   * redirect URIs registered on both OAuth apps have to agree with it.
   *
   * Env: `FERRY_BASE_PATH`. Default `/submit`.
   */
  basePath?: string

  /**
   * Explicit bag to read `FERRY_*` values from, consulted before
   * `globalThis.process.env`. Pass it on runtimes that have no `process`
   * global, such as Cloudflare Workers, where the variables instead arrive as
   * an argument to `fetch`. Entries are typed `unknown` so a Workers `Env`
   * mixing string vars with bindings can be handed over as-is; only the string
   * ones are read.
   *
   * No env var of its own, since this is the mechanism env vars arrive by.
   */
  env?: Record<string, unknown>

  /**
   * Master secret, at least 32 characters, used to derive the key that
   * encrypts and authenticates the session cookie. Nothing else is derived
   * from it. Changing it invalidates every in-flight session, which costs
   * submitters nothing worse than starting the flow again.
   *
   * Env: `FERRY_SECRET`.
   */
  secret?: string

  /**
   * First day of the program, as `YYYY-MM-DD`. Hackatime time logged before it
   * is not counted and projects with no activity since then are left out, so
   * the form only ever shows work done for this event. Ferry also copies the
   * value into the `Start Date` row of the Airtable config table when that row
   * is blank, so the base's hour-counting automation has a window to work
   * with; a value already in Airtable always wins.
   *
   * Env: `FERRY_EVENT_START_DATE`.
   */
  eventStartDate?: string

  /** Hack Club Auth, the identity provider every submitter signs in through. */
  hackClubAuth?: {
    /** Client id of the OAuth app. Env: `FERRY_HCA_CLIENT_ID`. */
    clientId?: string
    /** Client secret of the OAuth app. Env: `FERRY_HCA_CLIENT_SECRET`. */
    clientSecret?: string
    /**
     * Scopes requested at the authorize step. An app has to be permitted for
     * every scope it asks for or the authorize step fails, so this needs to
     * agree with what the app was actually granted.
     *
     * Env: `FERRY_HCA_SCOPES`, space or comma separated. Default
     * `['basic_info', 'name', 'verification_status', 'birthdate', 'address']`,
     * the standard YSWS set. The phone number is saved whenever Hack Club Auth
     * returns one, which `basic_info` already covers; `phone` grants the same
     * field on its own.
     */
    scopes?: string[]
  }

  /** Hackatime, the coding-time tracker Ferry pulls each submitter's hours from. */
  hackatime?: {
    /**
     * `required` puts the Hackatime connection in the flow and syncs the
     * submitter's projects into Airtable. `off` skips the step altogether and
     * sends them straight on to the form, and the client id and secret below
     * stop being required.
     *
     * Env: `FERRY_HACKATIME_MODE`. Default `required`.
     */
    mode?: 'required' | 'off'
    /**
     * Client id of the OAuth app, which Hackatime labels the app's "UID".
     * Env: `FERRY_HACKATIME_CLIENT_ID`.
     */
    clientId?: string
    /** Client secret of the OAuth app. Env: `FERRY_HACKATIME_CLIENT_SECRET`. */
    clientSecret?: string
    /**
     * Scopes requested at the authorize step.
     *
     * Env: `FERRY_HACKATIME_SCOPES`, space or comma separated. Default
     * `['profile', 'read']`, which is enough to read the user's numeric id and
     * the projects they have logged time against.
     */
    scopes?: string[]
  }

  /** The program's Airtable base, where all submitter data lands. */
  airtable?: {
    /**
     * Personal access token scoped to the base, needing record read and write.
     *
     * Env: `FERRY_AIRTABLE_API_KEY`.
     */
    apiKey?: string
    /** Id of the base, e.g. `appXXXXXXXXXXXXXX`. Env: `FERRY_AIRTABLE_BASE_ID`. */
    baseId?: string
    /**
     * Table names, for a base that has renamed them away from the template's.
     * Each one defaults to the template name.
     *
     * No env vars; set these in code.
     */
    tables?: {
      /** One row per submitter, keyed on Slack ID. Default `User`. */
      users?: string
      /**
       * One row per Hackatime project per submitter, holding the seconds
       * counted since `eventStartDate`. Default `Hackatime Projects`.
       */
      hackatimeProjects?: string
      /**
       * One row per submitted project. Ferry never reads or writes this table
       * itself: Fillout creates the rows and the base's automations fill them
       * in. Default `YSWS Project Submission`.
       */
      submissions?: string
      /**
       * Key/value settings shared between Ferry and the base's automations,
       * currently just `Start Date`. Default `YSWS Config`.
       */
      config?: string
    }
  }

  /** The Fillout form submitters are handed off to at the end of the flow. */
  fillout?: {
    /**
     * Published URL of the form. Ferry redirects here once the submitter
     * exists in Airtable, appending the linking key as a query parameter so
     * the form can pre-fetch their `User` row and attach the submission to it.
     *
     * Env: `FERRY_FILLOUT_FORM_URL`.
     */
    formUrl?: string
    /**
     * Query parameter that carries the `Auth Token` from the submitter's
     * `User` row. It has to match the parameter the form filters its `User`
     * pre-fetch on, or every submission arrives unlinked.
     *
     * No env var; set it in code. Default `auth_token`.
     */
    linkingKeyParam?: string
  }

  /** The encrypted cookie that carries state across the two OAuth round trips. */
  session?: {
    /** Name of the cookie. No env var; set it in code. Default `ferry_session`. */
    cookieName?: string
    /**
     * How long a session stays valid, in seconds. It only has to outlast a
     * submitter's trip out to both providers and back.
     *
     * No env var; set it in code. Default 3600.
     */
    ttlSeconds?: number
    /**
     * Whether to set the `Secure` cookie attribute. Browsers silently drop a
     * `Secure` cookie sent over plain http, so forcing it on breaks
     * `http://localhost`. Left unset, Ferry works it out per request: the
     * scheme of `baseUrl` if one is configured, otherwise `x-forwarded-proto`,
     * otherwise the scheme of the request itself.
     *
     * Env: `FERRY_SESSION_SECURE`.
     */
    secure?: boolean
  }
}

/**
 * The state Ferry keeps in the encrypted session cookie, which lives only for
 * the length of one run through the flow.
 *
 * Deliberately minimal, and OAuth access tokens are never among it. The
 * Hackatime token goes onto the submitter's Airtable row instead, where the
 * base's automations can reach it long after the session is gone.
 */
export interface SessionData {
  /** OAuth `state` for the in-flight authorization, compared on the way back. */
  state?: string
  /** Which provider that in-flight authorization is with. */
  pending?: 'hca' | 'hackatime'
  /**
   * The `Auth Token` from the submitter's Airtable `User` row, once known. It
   * is what ties them to the submission they are about to fill out.
   */
  authToken?: string
  /** Record id of the submitter's Airtable `User` row, once it is upserted. */
  userRecordId?: string
  /** Expiry as epoch seconds, stamped on commit and checked on read. */
  exp?: number
}
